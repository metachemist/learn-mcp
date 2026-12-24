import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { member, migrate, post, signUp } from "./sign-in.ts";

// Who may see what. Every check goes through /mcp with a token from the real sign-in flow.

type ToolResult = { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
type Person = { userId: string; orgId: string; id: string; role: string };

async function send<T>(accessToken: string, method: string, params: Record<string, unknown> = {}) {
	const response = await post(method, params, accessToken);
	expect(response.status).toBe(200);
	const body = await response.text();
	const json = body.startsWith("{") ? body : (body.split("\n").find((line) => line.startsWith("data:")) ?? "").slice(5);
	return JSON.parse(json) as { result?: T; error?: { message: string } };
}
const call = async (accessToken: string, name: string, args: Record<string, unknown> = {}) =>
	(await send<ToolResult>(accessToken, "tools/call", { name, arguments: args })).result as ToolResult;

let amna = "";
let bilal = "";
let amnaRow: Person;
let bilalRow: Person;
let amnaNote = "";

beforeAll(async () => {
	await migrate();
	amna = (await signUp("amna@example.com", "Amna")).access_token;
	bilal = (await signUp("bilal@example.com", "Bilal")).access_token;
	amnaRow = (await member("amna@example.com").first<Person>()) as Person;
	bilalRow = (await member("bilal@example.com").first<Person>()) as Person;
	const saved = await call(amna, "create_note", { title: "Amna's secret", body: "Margin is 12 percent." });
	amnaNote = saved.structuredContent?.id as string;
});

describe("private notes", () => {
	it("stores a note under the company and user from the token", async () => {
		expect(await env.NOTES.get(`org:${amnaRow.orgId}:user:${amnaRow.userId}:note:${amnaNote}`)).toContain("Margin is 12 percent.");
	});

	it("another user can't read, delete or list it, even with the exact id", async () => {
		const read = await call(bilal, "get_note", { id: amnaNote });
		expect(read.isError).toBe(true);
		expect(JSON.stringify(read)).not.toContain("Margin");
		expect((await call(bilal, "delete_note", { id: amnaNote })).isError).toBe(true);
		expect((await call(bilal, "list_notes")).structuredContent).toEqual({ notes: [] });

		// Still there for its owner.
		expect((await call(amna, "get_note", { id: amnaNote })).structuredContent).toMatchObject({ title: "Amna's secret" });
	});

	it("another user can't reach it as a resource either", async () => {
		expect((await send(bilal, "resources/read", { uri: `note://${amnaNote}` })).error).toBeDefined();
		expect((await send<{ resources: unknown[] }>(bilal, "resources/list")).result?.resources).toEqual([]);
	});

	it("a page cursor taken from another user shows none of their notes", async () => {
		await call(amna, "create_note", { title: "Amna's second", body: "x" });
		const { nextCursor } = (await call(amna, "list_notes", { limit: 1 })).structuredContent ?? {};
		expect(typeof nextCursor).toBe("string");
		expect(JSON.stringify(await call(bilal, "list_notes", { cursor: nextCursor }))).not.toContain("Amna");
	});
});

describe("list_company_members", () => {
	it("shows an admin their own company only", async () => {
		const result = await call(amna, "list_company_members");
		expect(result.structuredContent).toEqual({ members: [{ name: "Amna", email: "amna@example.com", role: "admin" }] });
	});

	it("ignores a company id slipped into the arguments", async () => {
		const result = await call(amna, "list_company_members", { orgId: bilalRow.orgId, organizationId: bilalRow.orgId });
		expect(JSON.stringify(result)).not.toContain("bilal@example.com");
	});

	it("pages through a bigger company", async () => {
		await env.AUTH_DB.prepare(`insert into member (id, "organizationId", "userId", role, "createdAt") values ('extra', ?, ?, 'member', ?)`)
			.bind(amnaRow.orgId, bilalRow.userId, new Date().toISOString())
			.run();
		const first = await call(amna, "list_company_members", { limit: 1 });
		expect(first.structuredContent).toMatchObject({ members: [{ name: "Amna" }], nextOffset: 1 });
		const second = await call(amna, "list_company_members", { limit: 1, offset: 1 });
		expect(second.structuredContent).toEqual({ members: [{ name: "Bilal", email: "bilal@example.com", role: "member" }] });
	});

	it("gives a member a clear 403 and no names, from the first call after a demotion", async () => {
		await env.AUTH_DB.prepare("update member set role = 'member' where id = ?").bind(bilalRow.id).run();
		const result = await call(bilal, "list_company_members");
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("403 Forbidden");
		expect(result.structuredContent).toBeUndefined();
		expect(JSON.stringify(result)).not.toContain("@example.com");
	});
});
