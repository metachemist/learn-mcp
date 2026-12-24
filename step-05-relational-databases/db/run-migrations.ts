import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Client } from "pg";

const MIGRATIONS_DIR = join(import.meta.dirname, "migrations");

/**
 * Applies the numbered SQL files in db/migrations/ in order, each one once, and returns the ones it ran.
 * Used by `npm run db:migrate` and by the tests, so tests prove the same path your real database takes.
 */
export async function runMigrations(client: Client): Promise<string[]> {
	// Two runs at the same time would both see a file as "not applied". The lock makes the second one wait.
	await client.query("select pg_advisory_lock(hashtext('learn-mcp-migrations'))");
	try {
		await client.query(`
			create table if not exists schema_migrations (
				name text primary key,
				checksum text not null,
				applied_at timestamptz not null default now()
			)`);
		const { rows } = await client.query<{ name: string; checksum: string }>("select name, checksum from schema_migrations");
		const applied = new Map(rows.map((row) => [row.name, row.checksum]));

		const files = (await readdir(MIGRATIONS_DIR)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
		const ran: string[] = [];
		for (const name of files) {
			const sql = await readFile(join(MIGRATIONS_DIR, name), "utf8");
			const checksum = createHash("sha256").update(sql).digest("hex");
			if (applied.has(name)) {
				// An edited file would never run again here, but would run on a new database, so the two would differ.
				if (applied.get(name) !== checksum) throw new Error(`${name} changed after it was applied. Add a new migration instead.`);
				continue;
			}
			await applyOne(client, name, sql, checksum);
			ran.push(name);
		}
		return ran;
	} finally {
		await client.query("select pg_advisory_unlock(hashtext('learn-mcp-migrations'))");
	}
}

/** The SQL and its record share one transaction: both happen, or neither does. */
async function applyOne(client: Client, name: string, sql: string, checksum: string) {
	await client.query("begin");
	try {
		await client.query(sql);
		await client.query("insert into schema_migrations (name, checksum) values ($1, $2)", [name, checksum]);
		await client.query("commit");
	} catch (error) {
		await client.query("rollback");
		throw new Error(`${name} failed and was rolled back: ${error instanceof Error ? error.message : error}`, { cause: error });
	}
}
