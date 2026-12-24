import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, inject, it } from "vite-plus/test";
import { copyDemoTo } from "../db/copy-demo.ts";
import { withDb } from "../src/db.ts";
import { QUESTION_NAMES } from "../src/questions.ts";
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

beforeAll(async () => {
	await migrate();
	amna = (await signUp("amna@example.com", "Amna")).access_token;
	bilal = (await signUp("bilal@example.com", "Bilal")).access_token;
	amnaRow = (await member("amna@example.com").first<Person>()) as Person;
	bilalRow = (await member("bilal@example.com").first<Person>()) as Person;
	// Amna's company has the sample sales. Bilal's has one customer and one order of its own.
	await withDb(inject("ownerUrl"), async (db) => {
		await copyDemoTo(db, amnaRow.orgId);
		const org = [bilalRow.orgId];
		await db.query("insert into customers values ($1, 1, 'Bilal Only Shop', 'shop@bilal.example', 'Gwadar')", org);
		await db.query("insert into categories values ($1, 1, 'Tools')", org);
		await db.query("insert into products values ($1, 1, 1, 'Hammer', 10)", org);
		await db.query("insert into orders values ($1, 1, 'SO-1001', 1, '2026-11-15')", org);
		await db.query("insert into order_items values ($1, 1, 1, 3, 10)", org);
	});
});

describe("each company's sales", () => {
	it.each(QUESTION_NAMES)("%s never mixes two companies", async (question) => {
		const [hers, his] = await Promise.all([amna, bilal].map((who) => call(who, "answer_business_question", { question, limit: 50 })));
		expect(hers?.isError).toBeUndefined();
		expect(his?.isError).toBeUndefined();
		expect(JSON.stringify(hers)).not.toMatch(/Bilal Only Shop|Hammer|Gwadar|Tools/);
		expect(JSON.stringify(his)).not.toMatch(/Blue Harbor|Basmati|Karachi|Grains/);
	});

	it("counts only the caller's own order", async () => {
		const result = await call(bilal, "answer_business_question", { question: "monthly_revenue" });
		expect(result.structuredContent?.rows).toEqual([{ month: "2026-11", revenue: 30, orders: 1, units: 3 }]);
	});

	it("ignores a company id slipped into the arguments", async () => {
		for (const name of ["answer_business_question", "describe_schema", "compare_designs"]) {
			const result = await call(bilal, name, { question: "best_customers", orgId: amnaRow.orgId, org_id: amnaRow.orgId });
			expect(JSON.stringify(result)).not.toContain("Blue Harbor");
		}
	});

	it("shows row counts for the caller's company only, and no spreadsheet to someone who has none", async () => {
		const tables = (await call(bilal, "describe_schema")).structuredContent?.tables as { name: string; rows: number }[];
		expect(tables.map((t) => t.rows)).toEqual([1, 1, 1, 1, 1]);
		const compared = await call(bilal, "compare_designs");
		expect(compared.isError).toBe(true);
		expect(JSON.stringify(compared)).not.toContain("Blue Harbor");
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
