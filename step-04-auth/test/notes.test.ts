import { exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { migrate, post, signUp } from "./sign-in.ts";

// These tests run in the Workers runtime and call the Worker the way an MCP client does:
// one JSON-RPC message per HTTP request, no handshake, no session.

type ToolResult = {
	isError?: boolean;
	content: { type: string; text: string }[];
	structuredContent?: Record<string, unknown>;
};
type ToolInfo = { name: string; description: string; annotations?: Record<string, boolean> };

let accessToken = "";
beforeAll(async () => {
	await migrate();
	accessToken = (await signUp("notes@example.com")).access_token;
});

async function rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
	const response = await post(method, params, accessToken);
	expect(response.status).toBe(200);
	const body = await response.text();
	// The reply is plain JSON or one server-sent event; read the JSON-RPC message from either.
	const json = body.startsWith("{") ? body : (body.split("\n").find((line) => line.startsWith("data:")) ?? "").slice(5);
	return (JSON.parse(json) as { result: T }).result;
}

const call = (name: string, args: Record<string, unknown> = {}) =>
	rpc<ToolResult>("tools/call", { name, arguments: args });

async function createNote(title: string, body: string): Promise<string> {
	const result = await call("create_note", { title, body });
	expect(result.isError).toBeUndefined();
	return result.structuredContent?.id as string;
}

describe("tool design", () => {
	it("lists the notes and member tools, each with a real description and honest annotations", async () => {
		const { tools } = await rpc<{ tools: ToolInfo[] }>("tools/list", {});
		expect(tools.map((t) => t.name).sort()).toEqual(["create_note", "delete_note", "get_note", "list_company_members", "list_notes"]);
		for (const tool of tools) expect(tool.description.length).toBeGreaterThan(40);

		const byName = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
		expect(byName.list_notes?.readOnlyHint).toBe(true);
		expect(byName.get_note?.readOnlyHint).toBe(true);
		expect(byName.create_note?.readOnlyHint).toBe(false);
		expect(byName.delete_note?.destructiveHint).toBe(true);
	});
});

describe("notes in KV", () => {
	it("creates a note, reads it back and finds it in the list", async () => {
		const id = await createNote("Karachi Foods", "Wants a price list on Friday.");

		const read = await call("get_note", { id });
		expect(read.structuredContent).toMatchObject({ id, title: "Karachi Foods", body: "Wants a price list on Friday." });

		const list = await call("list_notes", {});
		const notes = list.structuredContent?.notes as { id: string; title: string }[];
		expect(notes.find((n) => n.id === id)?.title).toBe("Karachi Foods");
		// The list is a summary: full text stays out so a long list can't flood the model's context.
		expect(JSON.stringify(list.structuredContent)).not.toContain("price list on Friday");
	});

	it("deletes a note, and it is gone afterwards", async () => {
		const id = await createNote("Temporary", "Delete me.");
		const deleted = await call("delete_note", { id });
		expect(deleted.structuredContent).toEqual({ deleted: true, id });

		const read = await call("get_note", { id });
		expect(read.isError).toBe(true);
	});

	it("pages through notes with a cursor", async () => {
		for (let i = 0; i < 3; i++) await createNote(`Paged ${i}`, "x");
		const first = await call("list_notes", { limit: 1 });
		expect((first.structuredContent?.notes as unknown[]).length).toBe(1);
		const cursor = first.structuredContent?.nextCursor as string;
		expect(typeof cursor).toBe("string");

		const second = await call("list_notes", { limit: 1, cursor });
		const firstId = (first.structuredContent?.notes as { id: string }[])[0]?.id;
		const secondId = (second.structuredContent?.notes as { id: string }[])[0]?.id;
		expect(secondId).toBeDefined();
		expect(secondId).not.toBe(firstId);
	});
});

describe("recoverable errors", () => {
	const missing = "00000000-0000-4000-8000-000000000000";

	it("get_note on a missing id tells the model what to do next", async () => {
		const result = await call("get_note", { id: missing });
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("list_notes");
	});

	it("delete_note on a missing id says nothing was deleted", async () => {
		const result = await call("delete_note", { id: missing });
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("nothing was deleted");
	});

	it("rejects a malformed id and an empty title before touching storage", async () => {
		const badId = await call("get_note", { id: "not-an-id" });
		expect(badId.isError).toBe(true);
		expect(badId.content[0]?.text).toContain("list_notes");

		const emptyTitle = await call("create_note", { title: "   ", body: "text" });
		expect(emptyTitle.isError).toBe(true);
	});

	it("rejects a note body over 2000 characters", async () => {
		const result = await call("create_note", { title: "Long", body: "x".repeat(2001) });
		expect(result.isError).toBe(true);
	});
});

describe("a stateless server", () => {
	it("keeps 20 concurrent create_note calls apart, each stored under its own id", async () => {
		const titles = Array.from({ length: 20 }, (_, i) => `Concurrent ${i}`);
		const ids = await Promise.all(titles.map((title) => createNote(title, `body of ${title}`)));
		expect(new Set(ids).size).toBe(20);

		// Read every note back: each id must return its own title, not another caller's.
		const reads = await Promise.all(ids.map((id) => call("get_note", { id })));
		reads.forEach((read, i) => expect(read.structuredContent?.title).toBe(titles[i]));
	});

	it("does not serve anything outside /mcp", async () => {
		const response = await exports.default.fetch("https://example.com/");
		expect(response.status).toBe(404);
	});
});
