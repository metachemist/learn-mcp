import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { type Caller, toRole } from "./caller.ts";

const listInput = z.object({
	limit: z.number().int().min(1).max(100).default(50).describe("How many people to return, 1 to 100. Default 50."),
	offset: z
		.number()
		.int()
		.min(0)
		.max(100_000)
		.default(0)
		.describe("How many people to skip. Use 0 for the first page, then the nextOffset from the previous result."),
});
const listOutput = z.object({
	members: z.array(z.object({ name: z.string(), email: z.string(), role: z.enum(["admin", "member"]) })),
	nextOffset: z.number().optional().describe("Present when more people exist. Pass it as offset to continue."),
});

/** Registers the admin-only tool. Members can see it in the list, but every call checks the role. */
export function registerMemberTools(server: McpServer, db: D1Database, caller: Caller): void {
	server.registerTool(
		"list_company_members",
		{
			title: "List company members",
			description:
				"List the people in the user's own company with their name, email and role (admin or member). Use this when the user asks who is in their company or who its admins are. Only company admins may use it; for anyone else it returns a 403 error.",
			inputSchema: listInput,
			outputSchema: listOutput,
			annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		},
		async ({ limit, offset }) => {
			// The check belongs here: hiding a tool from a list would not stop someone calling it by name.
			// caller.role was read from the database at the start of this request, not from the token.
			if (caller.role !== "admin") {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: "403 Forbidden: only company admins can list members, and this user's role is member. Don't retry. Tell the user to ask an admin of their company.",
						},
					],
				};
			}
			// The company comes from the verified caller. Asking for one extra row shows whether more exist.
			const { results } = await db
				.prepare(
					`select user.name, user.email, member.role from member join user on user.id = member."userId"
					 where member."organizationId" = ? order by user.name, user.id limit ? offset ?`,
				)
				.bind(caller.orgId, limit + 1, offset)
				.all<{ name: string; email: string; role: string }>();
			const members = results.slice(0, limit).map((row) => ({ name: row.name, email: row.email, role: toRole(row.role) }));
			const output = { members, ...(results.length > limit ? { nextOffset: offset + limit } : {}) };
			const summary = members.map((m) => `${m.name} <${m.email}>: ${m.role}`).join("\n") || "No more members.";
			return {
				content: [{ type: "text", text: results.length > limit ? `${summary}\n(more people: pass nextOffset)` : summary }],
				structuredContent: output,
			};
		},
	);
}
