import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { registerTools } from "./tools.ts";

// The handler is created once, when the Worker starts. It holds no request data, so sharing it is safe.
// For every request it calls this factory, which builds a brand-new McpServer. Nothing a request
// touches lives in module scope, so any copy of the Worker can answer any request (book lesson 17.4).
const handler = createMcpHandler(() => {
	const server = new McpServer({ name: "learn-mcp-step-01", version: "1.0.0" });
	registerTools(server);
	return server;
});

export default {
	// The handler serves /mcp by default and answers other paths itself.
	fetch(request, env, ctx) {
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler;
