import type { SalesQuery } from "./sales-db.ts";

/** What each table is for. The columns and keys are read from Postgres, so they can't go out of date. */
const TABLES = {
	customers: "The company's customers. A customer's name, email and city are stored here once.",
	categories: "Product categories.",
	products: "What the company sells. list_price is today's price, not what past orders paid.",
	orders: "One row per order: who ordered and when. An order's total is the sum of its order_items.",
	order_items: "One row per product in an order. unit_price is the price paid that day, copied on purpose so that a later price change can't alter past revenue. Revenue = unit_price * quantity.",
} as const;

export async function describeSchema(query: SalesQuery) {
	// $1 isn't needed to read column names, but every query gets it, so it is used in a harmless way.
	const columns = await query<{ table: string; name: string; type: string; nullable: number }>(`
		select c.relname as table, a.attname as name, format_type(a.atttypid, a.atttypmod) as type, (not a.attnotnull)::int as nullable
		from pg_attribute a join pg_class c on c.oid = a.attrelid
		where $1::text is not null and c.relnamespace = 'public'::regnamespace and c.relname in ('${Object.keys(TABLES).join("', '")}')
			and a.attnum > 0 and not a.attisdropped
		order by a.attnum`);
	const rules = await query<{ table: string; kind: string; rule: string }>(`
		select c.relname as table, k.contype::text as kind, pg_get_constraintdef(k.oid) as rule
		from pg_constraint k join pg_class c on c.oid = k.conrelid
		where $1::text is not null and c.relnamespace = 'public'::regnamespace and c.relname in ('${Object.keys(TABLES).join("', '")}')
			and k.contype in ('p', 'f', 'u', 'c')
		order by k.conname`);
	const counts = await query<{ table: string; rows: number }>(
		Object.keys(TABLES).map((table) => `select '${table}' as table, count(*)::int as rows from ${table} where org_id = $1`).join(" union all "),
	);
	return Object.entries(TABLES).map(([name, purpose]) => {
		const rulesOf = (kind: string) => rules.filter((r) => r.table === name && r.kind === kind).map((r) => r.rule);
		return {
			name,
			purpose,
			rows: counts.find((c) => c.table === name)?.rows ?? 0,
			columns: columns.filter((c) => c.table === name).map((c) => ({ name: c.name, type: c.type, nullable: c.nullable === 1 })),
			primaryKey: rulesOf("p")[0] ?? "",
			foreignKeys: rulesOf("f"),
			unique: rulesOf("u"),
			checks: rulesOf("c"),
		};
	});
}
