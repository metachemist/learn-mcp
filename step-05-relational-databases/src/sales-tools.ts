import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { COMPARISON_NAMES, compareDesigns } from "./comparisons.ts";
import { QUESTION_NAMES, QUESTIONS } from "./questions.ts";
import type { Row, SalesDb } from "./sales-db.ts";
import { describeSchema } from "./schema.ts";

// Three read-only tools over the company's sales. The model chooses a question from a fixed list, and the
// SQL behind it was written and reviewed by us. No tool accepts SQL, a table name or a company ID.

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const problem = (text: string) => ({ isError: true as const, content: [{ type: "text" as const, text }] });
const NO_DATA = "This company has no sales data yet. Tell the user their sales haven't been loaded, and don't guess any figures.";

/** The model gets advice it can act on. The real error, which may name hosts or tables, goes to the logs only. */
const databaseProblem = (error: unknown) => {
	console.error("Sales query failed:", error);
	return problem("The sales database didn't answer. Try once more. If it fails again, tell the user it is unavailable, and don't guess any figures.");
};

const cell = z.union([z.string(), z.number(), z.null()]);
const toLine = (row: Row) => Object.entries(row).map(([key, value]) => `${key}: ${value ?? "none"}`).join(", ");

const schemaOutput = z.object({
	tables: z.array(
		z.object({
			name: z.string(),
			purpose: z.string(),
			rows: z.number().describe("Rows that belong to the user's company."),
			columns: z.array(z.object({ name: z.string(), type: z.string(), nullable: z.boolean() })),
			primaryKey: z.string(),
			foreignKeys: z.array(z.string()),
			unique: z.array(z.string()),
			checks: z.array(z.string()),
		}),
	),
});

const questionInput = z.object({
	question: z
		.enum(QUESTION_NAMES)
		.describe(`The question to answer. ${QUESTION_NAMES.map((name) => `${name}: ${QUESTIONS[name].answers}`).join(". ")}.`),
	from: z.iso.date().optional().describe("First order date to include, as YYYY-MM-DD. Leave out to start at the first order."),
	to: z.iso.date().optional().describe("Last order date to include, as YYYY-MM-DD. Leave out to end at the latest order."),
	limit: z.number().int().min(1).max(50).default(12).describe("How many rows to return, 1 to 50. Default 12."),
});
const questionOutput = z.object({
	question: z.enum(QUESTION_NAMES),
	period: z.object({ from: z.string(), to: z.string() }).describe("The dates the answer covers."),
	dataCovers: z.object({ from: z.string(), to: z.string() }).describe("The first and latest order dates the company has."),
	rows: z.array(z.record(z.string(), cell)),
	moreRows: z.boolean().describe("True when there are more rows than limit."),
});

const compareInput = z.object({
	question: z.enum(COMPARISON_NAMES).default("revenue_by_city").describe("The question to ask both designs. Use revenue_by_city for questions about a customer's city."),
});
const pair = { spreadsheet: z.number().nullable(), normalized: z.number().nullable() };
const compareOutput = z.object({
	question: z.enum(COMPARISON_NAMES),
	rowsInSpreadsheet: z.number(),
	totalRevenue: z.object(pair),
	differences: z.array(z.object({ name: z.string(), ...pair })).describe("Where the two answers differ, biggest first. null means that design has no figure for it."),
	moreDifferences: z.number(),
	sameInBoth: z.number(),
	anomalies: z.object({
		severalProductsInOneCell: z.array(z.object({ order_ref: z.string(), product: z.string(), unit_price: z.string() })),
		customersWithSeveralCities: z
			.array(z.object({ customer: z.string(), city: z.string(), rows: z.number(), first_order: z.string(), last_order: z.string() }))
			.describe("The update anomaly: one customer, with each city the spreadsheet gives them."),
		customersLostIfOneRowIsDeleted: z.array(z.string()).describe("The delete anomaly: customers who exist on a single row."),
		cannotAddProductBeforeFirstSale: z.literal(true).describe("The insert anomaly: every row needs an order, so an unsold product has no place."),
	}),
});

export function registerSalesTools(server: McpServer, salesDb: SalesDb): void {
	server.registerTool(
		"describe_schema",
		{
			title: "Describe the sales database",
			description:
				"Show how the company's sales database is designed: its tables, columns, keys and rules, and how many rows the company has in each. Use this when the user asks how the data is organised, what is stored, or how tables relate. It returns no sales figures; use answer_business_question for those.",
			inputSchema: z.object({}),
			outputSchema: schemaOutput,
			annotations: readOnly,
		},
		async () => {
			try {
				const tables = await salesDb(describeSchema);
				const text = tables
					.map((t) => `${t.name} (${t.rows} rows): ${t.purpose}\n  columns: ${t.columns.map((c) => `${c.name} ${c.type}`).join(", ")}\n  ${[t.primaryKey, ...t.foreignKeys, ...t.unique].join("; ")}`)
					.join("\n");
				return { content: [{ type: "text", text }], structuredContent: { tables } };
			} catch (error) {
				return databaseProblem(error);
			}
		},
	);

	server.registerTool(
		"answer_business_question",
		{
			title: "Answer a sales question",
			description:
				"Answer a question about the company's own sales with exact figures from its database: revenue, products, customers, categories, cities, orders and prices. Use this whenever the user asks about sales, such as 'who bought the most last month?', and pass from and to for any period they mention. Pick the closest question; if none fits, say so instead of estimating. Amounts are in the company's own currency, which isn't recorded, so don't add a currency sign.",
			inputSchema: questionInput,
			outputSchema: questionOutput,
			annotations: readOnly,
		},
		async ({ question, from, to, limit }) => {
			if (from && to && from > to) return problem(`from (${from}) is after to (${to}). Swap them and try again.`);
			try {
				return await salesDb(async (query) => {
					const [range] = await query<{ first: string | null; last: string | null }>(
						"select min(order_date)::text as first, max(order_date)::text as last from orders where org_id = $1",
					);
					if (!range?.first || !range.last) return problem(NO_DATA);
					// One extra row shows whether there are more.
					const found = await query(QUESTIONS[question].sql, from ?? null, to ?? null, limit + 1);
					const rows = found.slice(0, limit);
					const output = {
						question,
						period: { from: from ?? range.first, to: to ?? range.last },
						dataCovers: { from: range.first, to: range.last },
						rows,
						moreRows: found.length > limit,
					};
					const heading = `${question}, ${output.period.from} to ${output.period.to} (orders on record: ${range.first} to ${range.last})`;
					const text = rows.length ? rows.map(toLine).join("\n") : "Nothing found for this period.";
					return { content: [{ type: "text", text: `${heading}\n${text}${output.moreRows ? "\n(more rows: raise limit)" : ""}` }], structuredContent: output };
				});
			} catch (error) {
				return databaseProblem(error);
			}
		},
	);

	server.registerTool(
		"compare_designs",
		{
			title: "Compare the old spreadsheet with the database",
			description:
				"Ask the company's old sales spreadsheet and its normalized database the same question, and report where the answers differ and which problems in the spreadsheet cause it. Use this when the user asks why the old spreadsheet was wrong or contradictory, such as why a customer had two cities, or why the data was reorganised. For ordinary sales questions use answer_business_question.",
			inputSchema: compareInput,
			outputSchema: compareOutput,
			annotations: readOnly,
		},
		async ({ question }) => {
			try {
				const result = await salesDb((query) => compareDesigns(query, question));
				if (!result.rowsInSpreadsheet) return problem("This company has no old spreadsheet to compare with. Use answer_business_question for its sales.");
				const { anomalies, totalRevenue } = result;
				const text = [
					`${question}: total revenue is ${totalRevenue.spreadsheet} from the spreadsheet and ${totalRevenue.normalized} from the database.`,
					...result.differences.map((d) => `- ${d.name}: spreadsheet ${d.spreadsheet ?? "no figure"}, database ${d.normalized ?? "no figure"}`),
					`Rows with several products in one cell, which can't be totalled: ${anomalies.severalProductsInOneCell.map((r) => r.order_ref).join(", ") || "none"}.`,
					...anomalies.customersWithSeveralCities.map((c) => `Update anomaly: ${c.customer} is in ${c.city} on ${c.rows} rows (${c.first_order} to ${c.last_order}).`),
					`Delete anomaly: deleting one row would erase these customers: ${anomalies.customersLostIfOneRowIsDeleted.join(", ") || "none"}.`,
					"Insert anomaly: a product can't be added before its first sale.",
				].join("\n");
				return { content: [{ type: "text", text }], structuredContent: { question, ...result } };
			} catch (error) {
				return databaseProblem(error);
			}
		},
	);
}
