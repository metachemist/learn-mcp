import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		// Each bootcamp step deploys as its own Worker, so earlier steps stay live while they are graded.
		name: "learn-mcp-step-04",
		// Today's date in UTC (a local date ahead of UTC is rejected). No nodejs_compat flag:
		// Node.js compatibility is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-22",
		entrypoint,
		env: {
			// Notes live in Workers KV, never in the Worker's memory: any copy of the Worker can answer the
			// next call. This namespace belongs to step 04 alone (a resource ID, not a secret).
			NOTES: bindings.kv({ id: "2adffa4d6e7b4d3782a6a9cebc7ff64e" }),
		},
	},
});
