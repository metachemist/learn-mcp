import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Client } from "pg";
import { runMigrations } from "../db/run-migrations.ts";

// Runs once in Node before the tests: starts an empty Postgres in Docker that this run owns, applies
// the real migrations to it, and removes it afterwards. Same major version as the Neon project (18). A mock would accept SQL that Postgres rejects.

export const TEST_PORT = Number(process.env.TEST_PG_PORT ?? 55432);
const CONTAINER = `learn-mcp-step-05-test-${TEST_PORT}`;
export const OWNER_URL = `postgresql://postgres:test-only@127.0.0.1:${TEST_PORT}/postgres`;
export const READER_URL = `postgresql://app_reader:test-only@127.0.0.1:${TEST_PORT}/postgres`;

const docker = (...args: string[]) => promisify(execFile)("docker", args);

export default async function setup() {
	await docker("rm", "-f", CONTAINER).catch(() => {}); // left over from a run that was stopped halfway
	await docker("run", "-d", "--rm", "--name", CONTAINER, "-e", "POSTGRES_PASSWORD=test-only",
		"-p", `127.0.0.1:${TEST_PORT}:5432`, "--tmpfs", "/var/lib/postgresql", "postgres:18-alpine");
	const teardown = async () => void (await docker("rm", "-f", CONTAINER));
	try {
		const client = await connectWhenReady();
		try {
			const first = await runMigrations(client);
			const second = await runMigrations(client);
			if (!first.length || second.length) throw new Error("Migrations must all run once, and none the second time.");
			await client.query("alter role app_reader with login password 'test-only'");
		} finally {
			await client.end();
		}
	} catch (error) {
		await teardown();
		throw error;
	}
	return teardown;
}

async function connectWhenReady(): Promise<Client> {
	for (let attempt = 1; ; attempt++) {
		const client = new Client({ connectionString: OWNER_URL });
		client.on("error", () => {});
		try {
			await client.connect();
			return client;
		} catch (error) {
			if (attempt === 100) throw error;
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
	}
}
