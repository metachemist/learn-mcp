import type { SalesQuery } from "./sales-db.ts";

// Asks the old spreadsheet and the normalized tables the same question, and finds the spreadsheet's
// problems in the caller's own rows. The numbers are looked up each time, never written into the text.

// What a careful person could total from the spreadsheet: a row with several products in one cell has no
// single price to multiply, so it adds nothing. CASE makes Postgres check that before it reads the number.
const FLAT = `(select *, case when unit_price !~ ';' then unit_price::numeric * quantity::integer end as amount
	from staging.flat_sales where org_id = $1) f`;
const NORMAL = `orders o join order_items i using (org_id, order_id) join customers c using (org_id, customer_id) join products p using (org_id, product_id)`;

/** For each question: how each design names a group. */
const GROUPS = {
	monthly_revenue: { flat: "to_char(f.order_date, 'YYYY-MM')", normal: "to_char(o.order_date, 'YYYY-MM')" },
	top_products: { flat: "f.product", normal: "p.name" },
	best_customers: { flat: "f.customer_name", normal: "c.name" },
	revenue_by_city: { flat: "f.customer_city", normal: "c.city" },
} as const;

export type Comparison = keyof typeof GROUPS;
export const COMPARISON_NAMES = Object.keys(GROUPS) as [Comparison, ...Comparison[]];

const MAX_ROWS = 25;

export async function compareDesigns(query: SalesQuery, question: Comparison) {
	const { flat, normal } = GROUPS[question];
	const answers = await query<{ name: string; spreadsheet: number | null; normalized: number | null }>(`
		with flat as (select ${flat} as name, sum(f.amount) as revenue from ${FLAT} group by 1),
		normal as (select ${normal} as name, sum(i.unit_price * i.quantity) as revenue from ${NORMAL} where o.org_id = $1 group by 1)
		select name, round(flat.revenue, 2)::float8 as spreadsheet, round(normal.revenue, 2)::float8 as normalized
		from flat full join normal using (name)
		order by abs(coalesce(normal.revenue, 0) - coalesce(flat.revenue, 0)) desc, name`);
	const [totals] = await query<{ spreadsheet: number; normalized: number; rows: number }>(`
		select coalesce((select round(sum(f.amount), 2) from ${FLAT}), 0)::float8 as spreadsheet,
			coalesce((select round(sum(unit_price * quantity), 2) from order_items where org_id = $1), 0)::float8 as normalized,
			(select count(*) from staging.flat_sales where org_id = $1)::int as rows`);
	const cities = await query<{ customer: string; city: string; rows: number; first_order: string; last_order: string }>(`
		select customer_name as customer, customer_city as city, count(*)::int as rows, min(order_date)::text as first_order, max(order_date)::text as last_order
		from staging.flat_sales
		where org_id = $1 and customer_email in (
			select customer_email from staging.flat_sales where org_id = $1 group by customer_email having count(distinct customer_city) > 1)
		group by customer_email, customer_name, customer_city order by customer_name, first_order limit ${MAX_ROWS}`);
	const fragile = await query<{ customer: string }>(`
		select min(customer_name) as customer from staging.flat_sales where org_id = $1
		group by customer_email having count(*) = 1 order by 1 limit ${MAX_ROWS}`);
	const squeezed = await query<{ order_ref: string; product: string; unit_price: string }>(`
		select order_ref, product, unit_price from staging.flat_sales where org_id = $1 and product like '%;%' order by row_no limit ${MAX_ROWS}`);

	const differences = answers.filter((row) => row.spreadsheet !== row.normalized);
	return {
		rowsInSpreadsheet: totals?.rows ?? 0,
		totalRevenue: { spreadsheet: totals?.spreadsheet ?? 0, normalized: totals?.normalized ?? 0 },
		differences: differences.slice(0, MAX_ROWS),
		moreDifferences: Math.max(0, differences.length - MAX_ROWS),
		sameInBoth: answers.length - differences.length,
		anomalies: {
			severalProductsInOneCell: squeezed,
			customersWithSeveralCities: cities,
			customersLostIfOneRowIsDeleted: fragile.map((row) => row.customer),
			cannotAddProductBeforeFirstSale: true as const,
		},
	};
}
