import type { McpServer } from "@modelcontextprotocol/server";
import { beforeAll, describe, expect, inject, it, vi } from "vite-plus/test";
import { copyDemoTo } from "../db/copy-demo.ts";
import { withDb } from "../src/db.ts";
import { registerSalesTools } from "../src/sales-tools.ts";
import { member, migrate, post, signUp } from "./sign-in.ts";

type ToolResult = { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
type ToolInfo = { name: string; description: string; annotations?: Record<string, boolean>; inputSchema: { properties?: Record<string, unknown> } };

let accessToken = "";
let emptyToken = "";
beforeAll(async () => {
	await migrate();
	accessToken = (await signUp("sales@example.com")).access_token;
	emptyToken = (await signUp("empty@example.com")).access_token;
	const row = await member("sales@example.com").first<{ orgId: string }>();
	await withDb(inject("ownerUrl"), (db) => copyDemoTo(db, row?.orgId ?? ""));
});

async function rpc<T>(method: string, params: Record<string, unknown> = {}, token = accessToken) {
	const body = await (await post(method, params, token)).text();
	const json = body.startsWith("{") ? body : (body.split("\n").find((line) => line.startsWith("data:")) ?? "").slice(5);
	return JSON.parse(json) as { result?: T; error?: { message: string } };
}
const call = async (name: string, args: Record<string, unknown> = {}, token = accessToken) =>
	(await rpc<ToolResult>("tools/call", { name, arguments: args }, token)).result as ToolResult;
const ask = async (question: string, args: Record<string, unknown> = {}) => {
	const result = await call("answer_business_question", { question, ...args });
	expect(result.isError, result.content[0]?.text).toBeUndefined();
	return result.structuredContent as { rows: Record<string, unknown>[]; moreRows: boolean; period: object; dataCovers: object };
};

describe("tool design", () => {
	it("offers read-only tools, and none that takes SQL or a company", async () => {
		const tools = (await rpc<{ tools: ToolInfo[] }>("tools/list")).result?.tools ?? [];
		expect(tools.map((t) => t.name).sort()).toEqual(["answer_business_question", "compare_designs", "describe_schema", "list_company_members"]);
		for (const tool of tools) {
			expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
			expect(tool.description).toContain("Use this when");
			expect(Object.keys(tool.inputSchema.properties ?? {}).join()).not.toMatch(/sql|query|table|org|company|user/i);
		}
	});

	it("refuses a question that isn't on the list, such as SQL", async () => {
		const reply = await rpc<ToolResult>("tools/call", { name: "answer_business_question", arguments: { question: "select * from customers" } });
		expect(reply.error !== undefined || reply.result?.isError === true).toBe(true);
		expect(JSON.stringify(reply)).not.toContain("Blue Harbor");
	});
});

describe("describe_schema", () => {
	it("reports the real columns and keys, and what the two prices mean", async () => {
		const { tables } = (await call("describe_schema")).structuredContent as { tables: Record<string, unknown>[] };
		expect(tables.map((t) => t.name)).toEqual(["customers", "categories", "products", "orders", "order_items"]);
		const items = tables.find((t) => t.name === "order_items");
		expect(items).toMatchObject({ rows: 1220, primaryKey: "PRIMARY KEY (org_id, order_id, product_id)" });
		expect(items?.foreignKeys).toContain("FOREIGN KEY (org_id, order_id) REFERENCES orders(org_id, order_id)");
		expect(items?.purpose).toContain("price paid");
	});
});

describe("answer_business_question", () => {
	it("gives twelve months that add up to the known total", async () => {
		const { rows, moreRows } = await ask("monthly_revenue");
		expect(rows).toHaveLength(12);
		expect(moreRows).toBe(false);
		expect(rows.reduce((sum, row) => sum + Number(row.revenue), 0)).toBeCloseTo(73962.02, 2);
	});

	it.each(["top_products", "best_customers", "revenue_by_category", "revenue_by_city"])("%s adds up to the same total", async (question) => {
		const { rows } = await ask(question, { limit: 50 });
		expect(rows.reduce((sum, row) => sum + Number(row.revenue), 0)).toBeCloseTo(73962.02, 2);
	});

	it("includes both the first and the last day of a period", async () => {
		const whole = await ask("monthly_revenue", { from: "2026-11-01", to: "2026-11-30" });
		expect(whole.rows).toEqual([(await ask("monthly_revenue")).rows[0]]);
		expect(whole.period).toEqual({ from: "2026-11-01", to: "2026-11-30" });
	});

	it("says when there are more rows, and what dates exist when a period is empty", async () => {
		expect(await ask("top_products", { limit: 3 })).toMatchObject({ rows: { length: 3 }, moreRows: true });
		expect(await ask("top_products", { from: "2030-01-01" })).toMatchObject({ rows: [], dataCovers: { from: "2025-12-01", to: "2026-11-30" } });
	});

	it("finds inactive customers, slow products, large orders and price changes", async () => {
		expect((await ask("inactive_customers")).rows.map((r) => r.customer)).toContain("Campus Canteen");
		// In a period with no sales, every product sold nothing, and all of them must still be listed.
		expect((await ask("slowest_products", { from: "2030-01-01", limit: 50 })).rows).toHaveLength(18);
		const totals = (await ask("largest_orders")).rows.map((r) => Number(r.total));
		expect(totals).toEqual([...totals].sort((a, b) => b - a));
		expect((await ask("price_changes")).rows).toContainEqual({ product: "Basmati Rice 5kg", lowest_paid: 18.5, highest_paid: 19.98, list_price: 19.98 });
		expect((await ask("average_order_value")).rows).toHaveLength(12);
	});

	it("knows an inactive customer's last order even when it was before the period asked about", async () => {
		const november = await ask("inactive_customers", { from: "2026-11-01", to: "2026-11-30" });
		expect(november.rows.length).toBeGreaterThan(0);
		for (const row of november.rows) expect(row.last_order).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(november.rows).toEqual((await ask("inactive_customers")).rows);
	});

	it("explains a reversed period and a company with no sales", async () => {
		const reversed = await call("answer_business_question", { question: "top_products", from: "2026-02-01", to: "2026-01-01" });
		expect(reversed).toMatchObject({ isError: true });
		expect(reversed.content[0]?.text).toContain("Swap them");
		const empty = await call("answer_business_question", { question: "top_products" }, emptyToken);
		expect(empty.content[0]?.text).toContain("no sales data yet");
	});
});

describe("compare_designs", () => {
	it("explains the two cities, and why the spreadsheet's total is too low", async () => {
		const result = await call("compare_designs");
		expect(result.structuredContent).toMatchObject({
			totalRevenue: { spreadsheet: 72821.08, normalized: 73962.02 },
			anomalies: { customersWithSeveralCities: [{ customer: "Blue Harbor Grocers", city: "Karachi", rows: 147 }, { customer: "Blue Harbor Grocers", city: "Lahore", rows: 41 }], customersLostIfOneRowIsDeleted: ["Campus Canteen"], severalProductsInOneCell: { length: 5 } },
		});
		expect(result.content[0]?.text).toContain("Blue Harbor Grocers is in Karachi on 147 rows");
	});

	it.each(["monthly_revenue", "top_products", "best_customers", "revenue_by_city"])("finds differences for %s", async (question) => {
		expect((await call("compare_designs", { question })).structuredContent).toMatchObject({ question, differences: expect.arrayContaining([expect.anything()]) });
	});
});

describe("when the database fails", () => {
	it("each tool gives advice, and keeps the real error out of the answer", async () => {
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		const handlers: ((args: object) => Promise<ToolResult>)[] = [];
		// Only registerTool is used, so a stand-in that collects the handlers is enough.
		const server = { registerTool: (_name: string, _config: object, handler: (args: object) => Promise<ToolResult>) => handlers.push(handler) };
		registerSalesTools(server as unknown as McpServer, () => Promise.reject(new Error("connect failed: secret-host.neon.tech")));
		expect(handlers).toHaveLength(3);
		for (const handler of handlers) {
			const result = await handler({ question: "monthly_revenue", limit: 12 });
			expect(result.isError).toBe(true);
			expect(result.content[0]?.text).toContain("Try once more");
			expect(JSON.stringify(result)).not.toContain("secret-host");
		}
		expect(logged).toHaveBeenCalledTimes(3);
		logged.mockRestore();
	});
});
