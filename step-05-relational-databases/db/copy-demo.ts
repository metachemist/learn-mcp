import type { Client } from "pg";

// Every table with sample data, parents before children so the foreign keys always have a row to point at.
const TABLES = {
	"staging.flat_sales": "row_no, order_ref, order_date, customer_name, customer_email, customer_city, product, category, unit_price, quantity",
	customers: "customer_id, name, email, city",
	categories: "category_id, name",
	products: "product_id, category_id, name, list_price",
	orders: "order_id, order_ref, customer_id, order_date",
	order_items: "order_id, product_id, quantity, unit_price",
};

/**
 * Copies the demo company's sales into another company: all of it, or nothing if anything fails.
 * The row numbers can stay the same, because the company is part of every key.
 */
export async function copyDemoTo(client: Client, orgId: string): Promise<Record<string, number>> {
	await client.query("begin");
	try {
		const { rowCount } = await client.query("select 1 from customers where org_id = $1 limit 1", [orgId]);
		if (rowCount) throw new Error("This company already has data, so nothing was copied.");
		const copied: Record<string, number> = {};
		for (const [table, columns] of Object.entries(TABLES)) {
			const result = await client.query(`insert into ${table} (org_id, ${columns}) select $1::text, ${columns} from ${table} where org_id = 'demo'`, [orgId]);
			copied[table] = result.rowCount ?? 0;
		}
		await client.query("commit");
		return copied;
	} catch (error) {
		await client.query("rollback");
		throw error;
	}
}
