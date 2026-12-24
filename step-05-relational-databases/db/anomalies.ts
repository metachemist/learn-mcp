import { connectAsOwner } from "./owner-client.ts";

// Shows the three anomalies of the flat spreadsheet. Everything is rolled back, so nothing is changed.
const { client } = await connectAsOwner();
const show = async (title: string, sql: string) => {
	const result = await client.query(sql);
	console.log(`\n${title}\n  ${sql.replace(/\s+/g, " ")}`);
	if (result.command === "SELECT") console.table(result.rows);
	else console.log(`  -> ${result.command}, ${result.rowCount} row(s)`);
};

try {
	await client.query("begin");
	await show("UPDATE ANOMALY: which city is Blue Harbor Grocers in?", `select customer_city, count(*)::int as rows, min(order_date)::text as first_seen, max(order_date)::text as last_seen
		from staging.flat_sales where customer_name = 'Blue Harbor Grocers' group by customer_city order by customer_city`);

	await show("DELETE ANOMALY: Campus Canteen before its only order is cancelled", `select customer_name, customer_email, order_ref from staging.flat_sales where customer_name = 'Campus Canteen'`);
	await show("Cancel that order", `delete from staging.flat_sales where order_ref = 'SO-1301'`);
	await show("Is Campus Canteen still a customer?", `select count(*)::int as rows_left from staging.flat_sales where customer_name = 'Campus Canteen'`);

	console.log("\nINSERT ANOMALY: add a new product that nobody has bought yet");
	const insert = "insert into staging.flat_sales (row_no, org_id, product, category, unit_price) values (9999, 'demo', 'Honey 500g', 'Snacks', '7.50')";
	console.log(`  ${insert}`);
	await client.query(insert).then(
		() => console.log("  -> accepted"),
		(error: Error) => console.log(`  -> refused: ${error.message}`),
	);
} finally {
	await client.query("rollback");
	await client.end();
}
