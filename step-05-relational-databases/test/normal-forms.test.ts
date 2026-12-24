import { describe, expect, inject, it } from "vitest";
import { copyDemoTo } from "../db/copy-demo.ts";
import { withDb } from "../src/db.ts";
import "./sign-in.ts"; // declares the type of inject("ownerUrl")

// As the owner, because the server can't read the in-between tables or change anything. Each call runs in a
// transaction that is rolled back, so no test can disturb another.
const query = async (...statements: string[]) =>
	withDb(inject("ownerUrl"), async (db) => {
		await db.query("begin");
		let rows: Record<string, unknown>[] = [];
		for (const sql of statements) rows = (await db.query(sql)).rows;
		await db.query("rollback");
		return rows;
	});

describe("first normal form", () => {
	it("splits SO-1008 into one row per product, each with its own price and quantity", async () => {
		const rows = await query(`select product, category, unit_price::text, quantity from staging.sales_1nf
			where order_ref = 'SO-1008' order by product`);
		expect(rows).toEqual([
			{ product: "Black Tea 500g", category: "Beverages", unit_price: "6.75", quantity: 4 },
			{ product: "Dates 1kg", category: "Snacks", unit_price: "8.90", quantity: 4 },
			{ product: "Potato Chips 12 pack", category: "Snacks", unit_price: "5.95", quantity: 6 },
			{ product: "Whole Wheat Flour 10kg", category: "Grains", unit_price: "14.00", quantity: 8 },
		]);
	});

	it("loses no order line and leaves no list in a cell", async () => {
		// Counts the separators, so the expected number comes from the spreadsheet and not from the migration.
		const [flat] = await query(`select sum(1 + (length(product) - length(replace(product, ';', ''))))::int as lines from staging.flat_sales where org_id = 'demo'`);
		const [split] = await query(`select count(*)::int as lines, (count(*) filter (where product || category like '%;%'))::int as lists from staging.sales_1nf`);
		expect(split).toEqual({ lines: flat.lines, lists: 0 });
	});

	it("refuses the same product twice in one order", async () => {
		await expect(query(`insert into staging.sales_1nf select * from staging.sales_1nf where order_ref = 'SO-1008'`)).rejects.toThrow(/duplicate key/);
	});
});

describe("second normal form", () => {
	it("keeps one row per order and per product, and every order line", async () => {
		const rows = await query(`select (select count(*) from staging.orders_2nf)::int as orders,
			(select count(*) from staging.products_2nf)::int as products,
			(select count(*) from staging.order_items_2nf) = (select count(*) from staging.sales_1nf) as same_lines`);
		expect(rows).toEqual([{ orders: 480, products: 18, same_lines: true }]);
	});
});

describe("third normal form", () => {
	it("gives the same revenue as the spreadsheet, month by month", async () => {
		const rows = await query(`
			with before as (select date_trunc('month', order_date) as month, sum(unit_price * quantity) as revenue from staging.sales_1nf group by 1),
			after as (select date_trunc('month', order_date) as month, sum(unit_price * quantity) as revenue
				from orders join order_items using (org_id, order_id) where org_id = 'demo' group by 1)
			select count(*)::int as months, bool_and(before.revenue = after.revenue) as equal from before full join after using (month)`);
		expect(rows).toEqual([{ months: 12, equal: true }]);
	});

	it("fixes the update anomaly: Blue Harbor Grocers has one city, the latest", async () => {
		expect(await query("select city from customers where org_id = 'demo' and name = 'Blue Harbor Grocers'")).toEqual([{ city: "Lahore" }]);
	});

	it("fixes the delete anomaly: Campus Canteen survives its cancelled order", async () => {
		const rows = await query(
			"delete from order_items where org_id = 'demo' and order_id = (select order_id from orders where org_id = 'demo' and order_ref = 'SO-1301')",
			"delete from orders where org_id = 'demo' and order_ref = 'SO-1301'",
			`select name, (select count(*)::int from orders o where o.org_id = c.org_id and o.customer_id = c.customer_id) as orders
				from customers c where org_id = 'demo' and name = 'Campus Canteen'`,
		);
		expect(rows).toEqual([{ name: "Campus Canteen", orders: 0 }]);
	});

	it("fixes the insert anomaly: a product can exist before anyone buys it", async () => {
		const rows = await query(`insert into products (org_id, category_id, name, list_price)
			select org_id, category_id, 'Honey 500g', 7.50 from categories where org_id = 'demo' and name = 'Snacks' returning name`);
		expect(rows).toEqual([{ name: "Honey 500g" }]);
	});

	it("keeps the price paid when the list price changes", async () => {
		const revenue = "select sum(unit_price * quantity) as total from order_items where org_id = 'demo'";
		expect(await query("update products set list_price = list_price * 2", revenue)).toEqual(await query(revenue));
	});

	it("refuses an order that points at another company's customer", async () => {
		await expect(
			query("insert into orders (org_id, order_ref, customer_id, order_date) select 'other-company', 'SO-1', customer_id, '2026-11-01' from customers limit 1"),
		).rejects.toThrow(/foreign key/);
	});

	it.each([
		["a quantity of zero", "update order_items set quantity = 0", /check constraint/],
		["a negative price", "update products set list_price = -1", /check constraint/],
		["two customers with one email", "update customers set email = 'same@example.com'", /duplicate key/],
		["deleting a customer who has orders", "delete from customers where name = 'Corner Pantry'", /foreign key/],
	])("refuses %s", async (_, sql, message) => {
		await expect(query(sql)).rejects.toThrow(message);
	});
});

describe("the seed script", () => {
	it("copies the demo sales into a company once, and leaves the demo alone", async () => {
		const orgId = `seed-${crypto.randomUUID()}`;
		await withDb(inject("ownerUrl"), async (db) => {
			const copied = await copyDemoTo(db, orgId);
			expect(copied).toMatchObject({ customers: 14, categories: 5, products: 18, orders: 480 });
			await expect(copyDemoTo(db, orgId)).rejects.toThrow(/already has data/);
		});
		const rows = await query(`select org_id = 'demo' as demo, sum(unit_price * quantity) as revenue from order_items
			where org_id in ('demo', '${orgId}') group by org_id order by 1`);
		expect(rows).toHaveLength(2);
		expect(rows[0].revenue).toBe(rows[1].revenue);
	});
});
