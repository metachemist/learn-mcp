import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// A DELIBERATELY BAD tool, kept only for the comparison in COMPARISON.md.
// It is never registered by src/index.ts, so it is not part of the running server.
// Compare it with `create_note` in notes.ts.
export function registerBadNoteTool(server: McpServer, kv: KVNamespace): void {
	server.registerTool(
		"do_note", // vague name: a model (or a tool search) can't tell what it does
		{
			// no description, so the model has nothing to decide with
			inputSchema: z.object({
				action: z.string(), // free text: "add"? "create"? "new"? "delete"? the model has to guess
				data: z.any(), // anything goes, so bad calls reach the handler
			}),
			// no outputSchema and no annotations: the host can't tell it deletes data
		},
		async ({ action, data }) => {
			if (action === "delete") await kv.delete(`note:${String(data)}`);
			else await kv.put(`note:${Date.now()}`, JSON.stringify(data)); // a clock-based key can collide
			return { content: [{ type: "text", text: "ok" }] }; // "ok" tells the model nothing
		},
	);
}
