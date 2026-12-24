import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { withDb } from "../src/db.ts";

const query = async (sql: string) => withDb(env.DATABASE_URL, async (db) => (await db.query(sql)).rows);

// Later migrations and compare_designs depend on these problems being in the spreadsheet.
describe("the flat spreadsheet", () => {
	it("covers a full year of orders", async () => {
		const [row] = await query(`select count(distinct order_ref)::int as orders,
			count(distinct date_trunc('month', order_date))::int as months from staging.flat_sales where org_id = 'demo'`);
		expect(row).toEqual({ orders: 480, months: 12 });
	});

	it("has rows with several products in one cell (breaks 1NF)", async () => {
		const [row] = await query("select count(*)::int as squeezed from staging.flat_sales where product like '%;%' and org_id = 'demo'");
		expect(row.squeezed).toBeGreaterThanOrEqual(3);
	});

	it("gives one customer two cities in the same month (update anomaly)", async () => {
		const rows = await query(`select distinct customer_name from staging.flat_sales where org_id = 'demo'
			group by customer_email, customer_name, date_trunc('month', order_date) having count(distinct customer_city) > 1`);
		expect(rows).toEqual([{ customer_name: "Blue Harbor Grocers" }]);
	});

	it("has a customer who exists on one row only (delete anomaly)", async () => {
		const rows = await query("select customer_name from staging.flat_sales where org_id = 'demo' group by customer_name having count(*) = 1");
		expect(rows).toEqual([{ customer_name: "Campus Canteen" }]);
	});

	it("can be read by the server but not changed", async () => {
		await expect(query("delete from staging.flat_sales")).rejects.toThrow(/permission denied/);
	});
});
