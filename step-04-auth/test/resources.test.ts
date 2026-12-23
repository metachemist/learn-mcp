import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

// Integration tests: they go through MCP the way a client does, not through the handler functions.

let nextId = 1000;

async function send(method: string, params: Record<string, unknown>) {
	const response = await exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
		body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
	});
	expect(response.status).toBe(200);
	const body = await response.text();
	const json = body.startsWith("{") ? body : (body.split("\n").find((line) => line.startsWith("data:")) ?? "").slice(5);
	return JSON.parse(json) as { result?: unknown; error?: { code: number; message: string } };
}

const rpc = async <T>(method: string, params: Record<string, unknown> = {}) => (await send(method, params)).result as T;

async function createNote(title: string, body: string): Promise<string> {
	const result = await rpc<{ structuredContent: { id: string } }>("tools/call", { name: "create_note", arguments: { title, body } });
	return result.structuredContent.id;
}

describe("notes as resources", () => {
	it("advertises the note://{id} template", async () => {
		const { resourceTemplates } = await rpc<{ resourceTemplates: { uriTemplate: string }[] }>("resources/templates/list");
		expect(resourceTemplates.map((t) => t.uriTemplate)).toContain("note://{id}");
	});

	it("creates a note, lists it as a resource and reads it back", async () => {
		const id = await createNote("Karachi Foods", "Wants a price list on Friday.");

		const { resources } = await rpc<{ resources: { uri: string; name: string }[] }>("resources/list");
		expect(resources).toContainEqual(expect.objectContaining({ uri: `note://${id}`, name: "Karachi Foods" }));

		const read = await rpc<{ contents: { uri: string; text: string }[] }>("resources/read", { uri: `note://${id}` });
		expect(read.contents[0]?.uri).toBe(`note://${id}`);
		expect(read.contents[0]?.text).toContain("Wants a price list on Friday.");
	});

	it("stops listing a deleted note, and reading it is an error", async () => {
		const id = await createNote("Temporary", "Delete me.");
		await rpc("tools/call", { name: "delete_note", arguments: { id } });

		const { resources } = await rpc<{ resources: { uri: string }[] }>("resources/list");
		expect(resources.map((r) => r.uri)).not.toContain(`note://${id}`);
		expect((await send("resources/read", { uri: `note://${id}` })).error).toBeDefined();
	});

	it("rejects an id that is not a note id, without touching KV", async () => {
		const reply = await send("resources/read", { uri: "note://not-a-uuid" });
		expect(reply.error?.message).toMatch(/note id/i);
	});

	it("reading a resource changes nothing", async () => {
		const id = await createNote("Read twice", "Same both times.");
		const before = await rpc<{ contents: { text: string }[] }>("resources/read", { uri: `note://${id}` });
		const after = await rpc<{ contents: { text: string }[] }>("resources/read", { uri: `note://${id}` });
		expect(after).toEqual(before);
		const { resources } = await rpc<{ resources: { uri: string }[] }>("resources/list");
		expect(resources.filter((r) => r.uri === `note://${id}`)).toHaveLength(1);
	});
});

describe("the summarize_notes prompt", () => {
	it("is listed with an optional tag argument", async () => {
		const { prompts } = await rpc<{ prompts: { name: string; arguments?: { name: string; required?: boolean }[] }[] }>("prompts/list");
		const prompt = prompts.find((p) => p.name === "summarize_notes");
		expect(prompt?.arguments).toContainEqual(expect.objectContaining({ name: "tag" }));
		expect(prompt?.arguments?.find((a) => a.name === "tag")?.required).toBeFalsy();
	});

	it("returns messages that point the model at the notes tools, with the tag filled in", async () => {
		const result = await rpc<{ messages: { role: string; content: { text: string } }[] }>("prompts/get", {
			name: "summarize_notes",
			arguments: { tag: "Karachi" },
		});
		const text = result.messages[0]?.content.text ?? "";
		expect(result.messages[0]?.role).toBe("user");
		expect(text).toContain("list_notes");
		expect(text).toContain("get_note");
		expect(text).toContain('"Karachi"');
	});

	it("works without a tag and covers every note", async () => {
		const result = await rpc<{ messages: { content: { text: string } }[] }>("prompts/get", { name: "summarize_notes", arguments: {} });
		expect(result.messages[0]?.content.text).toContain("Cover all the notes.");
	});

	it("rejects a tag that is too long", async () => {
		const reply = await send("prompts/get", { name: "summarize_notes", arguments: { tag: "x".repeat(51) } });
		expect(reply.error).toBeDefined();
	});
});
