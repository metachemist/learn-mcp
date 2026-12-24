import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { withDb } from "../src/db.ts";

describe("the database connection", () => {
	it("connects from the Workers runtime as the read-only role", async () => {
		const rows = await withDb(env.DATABASE_URL, async (db) => (await db.query("select current_user as name")).rows);
		expect(rows).toEqual([{ name: "app_reader" }]);
	});

	it("can't create tables or read the migration records", async () => {
		await expect(withDb(env.DATABASE_URL, (db) => db.query("create table public.oops (id int)"))).rejects.toThrow(/permission denied/);
		await expect(withDb(env.DATABASE_URL, (db) => db.query("select * from schema_migrations"))).rejects.toThrow(/permission denied/);
	});

	it("has no powers that would bypass row-level security later", async () => {
		const rows = await withDb(env.DATABASE_URL, async (db) =>
			(await db.query("select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = current_user")).rows);
		expect(rows).toEqual([{ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false }]);
	});
});
