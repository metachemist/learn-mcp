import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";
import { OWNER_URL, READER_URL } from "./test/postgres.ts";

const migrations = await readD1Migrations("./migrations");

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			// Throwaway values for tests only, so they never need your real .dev.vars.
			miniflare: {
				bindings: {
					BETTER_AUTH_SECRET: "test-only-secret-that-is-long-enough-0123456789",
					BETTER_AUTH_URL: "https://example.com",
					DATABASE_URL: READER_URL,
				},
			},
		}),
	],
	// The concurrency test fires 20 calls at once inside the Workers runtime. On a busy laptop that
	// can pass vitest's default 5 seconds, so give tests more room instead of getting false failures.
	test: { globalSetup: "./test/postgres.ts", testTimeout: 30_000, provide: { migrations, ownerUrl: OWNER_URL } },
});
