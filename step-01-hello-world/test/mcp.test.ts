import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

// These tests run inside the Workers runtime and call the Worker the way an MCP client does:
// one JSON-RPC message per HTTP request, with no handshake and no session.

type ToolResult = {
	isError?: boolean;
	content: { type: string; text: string }[];
	structuredContent?: Record<string, unknown>;
};

let nextId = 1;

async function rpc(method: string, params: Record<string, unknown>): Promise<ToolResult> {
	const response = await exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
	});
	expect(response.status).toBe(200);
	const body = await response.text();
	// The reply is either plain JSON or one server-sent event; read the JSON-RPC message from either.
	const json = body.startsWith("{") ? body : (body.split("\n").find((line) => line.startsWith("data:")) ?? "").slice(5);
	return (JSON.parse(json) as { result: ToolResult }).result;
}

const callTool = (name: string, args: Record<string, unknown>) => rpc("tools/call", { name, arguments: args });

describe("a stateless server", () => {
	it("answers 20 concurrent greet calls, each with its own name", async () => {
		const names = Array.from({ length: 20 }, (_, i) => `Person${i}`);
		const results = await Promise.all(names.map((name) => callTool("greet", { name })));

		results.forEach((result, i) => {
			// If one McpServer were shared between requests, replies could carry another caller's name.
			expect(result.isError).toBeUndefined();
			expect(result.structuredContent?.greeting).toContain(`Person${i}!`);
			expect(result.content[0]?.text).toContain(`Person${i}!`);
		});
	});

	it("lists both tools with descriptions and read-only annotations", async () => {
		const result = (await rpc("tools/list", {})) as unknown as {
			tools: { name: string; description: string; annotations?: { readOnlyHint?: boolean } }[];
		};
		expect(result.tools.map((tool) => tool.name).sort()).toEqual(["get_time", "greet"]);
		for (const tool of result.tools) {
			expect(tool.description.length).toBeGreaterThan(20);
			expect(tool.annotations?.readOnlyHint).toBe(true);
		}
	});
});

describe("greet", () => {
	it("rejects an empty name with a clear message", async () => {
		const result = await callTool("greet", { name: "   " });
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("name must not be empty");
	});
});

describe("get_time", () => {
	it("returns the time in the requested IANA zone", async () => {
		const result = await callTool("get_time", { timezone: "Asia/Karachi" });
		expect(result.isError).toBeUndefined();
		expect(result.structuredContent?.timezone).toBe("Asia/Karachi");
		expect(typeof result.structuredContent?.iso).toBe("string");
	});

	it("defaults to UTC when no zone is given", async () => {
		const result = await callTool("get_time", {});
		expect(result.structuredContent?.timezone).toBe("UTC");
	});

	it("returns a recoverable error for an unknown zone", async () => {
		const result = await callTool("get_time", { timezone: "Mars/Olympus" });
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("Asia/Karachi");
	});
});

describe("routing", () => {
	it("does not serve anything outside /mcp", async () => {
		const response = await exports.default.fetch("https://example.com/");
		expect(response.status).toBe(404);
	});
});
