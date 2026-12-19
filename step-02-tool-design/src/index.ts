import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { registerNotesTools } from "./notes.ts";

// The handler is created once, when the Worker starts. It holds no request data, so sharing it is safe.
// For every request it calls this factory, which builds a brand-new McpServer. The notes themselves are
// in Workers KV (env.NOTES), so any copy of the Worker sees the same notes (book lesson 17.4).
const handler = createMcpHandler(() => {
	const server = new McpServer({ name: "learn-mcp-step-02", version: "1.0.0" });
	registerNotesTools(server, env.NOTES);
	return server;
});

export default {
	// The handler serves /mcp by default and answers other paths itself.
	fetch(request, workerEnv, ctx) {
		return handler(request, workerEnv, ctx);
	},
} satisfies ExportedHandler;
