import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		// Each bootcamp step deploys as its own Worker, so earlier steps stay live while they are graded.
		name: "learn-mcp-step-05",
		// Step 05 was created on 2026-12-24, but the pinned local Workers runtime supports dates only up to
		// 2026-12-22, and tests won't start with a later one. No nodejs_compat flag:
		// Node.js compatibility is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-22",
		entrypoint,
		env: {
			// Copied from step 04 and removed later in this step, when sales data on Neon replaces the notes.
			// It has no namespace ID on purpose, so step 05 can never touch step 04's notes.
			NOTES: bindings.kv(),
			// Better Auth's database: users, sessions, companies and OAuth clients. Auth data only;
			// business data goes to Neon from step 05. The ID is a resource ID, not a secret.
			AUTH_DB: bindings.d1({ id: "8f2ba079-cd43-47b7-8898-bf6cf6cfc9af", name: "learn-mcp-step-05-auth" }),
			// Only the names are here. Values live in .dev.vars locally and as Worker secrets when deployed.
			BETTER_AUTH_SECRET: bindings.secret(),
			BETTER_AUTH_URL: bindings.secret(),
			// Neon, as the read-only app_reader role. The owner's login stays on your machine.
			DATABASE_URL: bindings.secret(),
		},
	},
});
