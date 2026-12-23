import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [cloudflareTest({ config: true })],
	// The concurrency test fires 20 calls at once inside the Workers runtime. On a busy laptop that
	// can pass vitest's default 5 seconds, so give tests more room instead of getting false failures.
	test: { testTimeout: 30_000 },
});
