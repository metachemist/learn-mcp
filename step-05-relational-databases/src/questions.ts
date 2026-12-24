// The ten questions and their SQL. The model picks a question by name and never writes or sees SQL to run.
//
// Every query takes the same values: $1 company, $2 first day, $3 last day (null means no limit), $4 rows.
// Amounts are rounded in Postgres, which adds decimals exactly, and only then turned into JSON numbers.

const IN_PERIOD = "($2::date is null or o.order_date >= $2) and ($3::date is null or o.order_date <= $3)";
const REVENUE = "round(sum(i.unit_price * i.quantity), 2)::float8";
// "using" joins on the company as well as the ID, so a join can't mix two companies' rows.
const SALES = "orders o join order_items i using (org_id, order_id)";

export const QUESTIONS = {
	monthly_revenue: {
		answers: "revenue, orders and units sold in each month, newest first",
		sql: `select to_char(o.order_date, 'YYYY-MM') as month, ${REVENUE} as revenue, count(distinct o.order_id)::int as orders, sum(i.quantity)::int as units
			from ${SALES} where o.org_id = $1 and ${IN_PERIOD}
			group by month order by month desc limit $4`,
	},
	top_products: {
		answers: "products with the highest revenue",
		sql: `select p.name as product, ${REVENUE} as revenue, sum(i.quantity)::int as units
			from ${SALES} join products p using (org_id, product_id) where o.org_id = $1 and ${IN_PERIOD}
			group by p.product_id, p.name order by revenue desc, product limit $4`,
	},
	slowest_products: {
		answers: "products that sold the fewest units, including those that sold none",
		sql: `select p.name as product, coalesce(sum(s.quantity), 0)::int as units
			from products p
			left join (select o.org_id, i.product_id, i.quantity from ${SALES} where o.org_id = $1 and ${IN_PERIOD}) s using (org_id, product_id)
			where p.org_id = $1
			group by p.product_id, p.name order by units, product limit $4`,
	},
	best_customers: {
		answers: "customers who spent the most",
		sql: `select c.name as customer, c.city, ${REVENUE} as revenue, count(distinct o.order_id)::int as orders
			from ${SALES} join customers c using (org_id, customer_id) where o.org_id = $1 and ${IN_PERIOD}
			group by c.customer_id, c.name, c.city order by revenue desc, customer limit $4`,
	},
	inactive_customers: {
		answers: "customers with no order in the 60 days before to (or before the latest order), longest silence first. It ignores from",
		// It looks at all orders up to the last day. Starting at $2 would hide older orders and report a
		// customer's last order as missing. "$2::date is null or true" only tells Postgres the type of $2.
		sql: `select c.name as customer, c.city, max(o.order_date)::text as last_order
			from customers c left join orders o on o.org_id = c.org_id and o.customer_id = c.customer_id and ($3::date is null or o.order_date <= $3)
			where c.org_id = $1 and ($2::date is null or true)
			group by c.customer_id, c.name, c.city
			having max(o.order_date) is null
				or max(o.order_date) < coalesce($3::date, (select max(order_date) from orders where org_id = $1)) - 60
			order by last_order nulls first, customer limit $4`,
	},
	revenue_by_category: {
		answers: "revenue and units for each product category",
		sql: `select g.name as category, ${REVENUE} as revenue, sum(i.quantity)::int as units
			from ${SALES} join products p using (org_id, product_id) join categories g using (org_id, category_id)
			where o.org_id = $1 and ${IN_PERIOD}
			group by g.category_id, g.name order by revenue desc, category limit $4`,
	},
	revenue_by_city: {
		answers: "revenue and number of customers for each customer city",
		sql: `select c.city, ${REVENUE} as revenue, count(distinct c.customer_id)::int as customers
			from ${SALES} join customers c using (org_id, customer_id) where o.org_id = $1 and ${IN_PERIOD}
			group by c.city order by revenue desc, city limit $4`,
	},
	average_order_value: {
		answers: "average amount per order in each month, newest first",
		sql: `select to_char(o.order_date, 'YYYY-MM') as month,
				round(sum(i.unit_price * i.quantity) / count(distinct o.order_id), 2)::float8 as average_order, count(distinct o.order_id)::int as orders
			from ${SALES} where o.org_id = $1 and ${IN_PERIOD}
			group by month order by month desc limit $4`,
	},
	largest_orders: {
		answers: "single orders with the highest total",
		sql: `select o.order_ref, o.order_date::text as order_date, c.name as customer, ${REVENUE} as total
			from ${SALES} join customers c using (org_id, customer_id) where o.org_id = $1 and ${IN_PERIOD}
			group by o.order_id, o.order_ref, o.order_date, c.name order by total desc, order_ref limit $4`,
	},
	price_changes: {
		answers: "products sold at more than one price, with the lowest and highest price paid and today's list price",
		sql: `select p.name as product, min(i.unit_price)::float8 as lowest_paid, max(i.unit_price)::float8 as highest_paid, p.list_price::float8 as list_price
			from ${SALES} join products p using (org_id, product_id) where o.org_id = $1 and ${IN_PERIOD}
			group by p.product_id, p.name, p.list_price having min(i.unit_price) <> max(i.unit_price) order by product limit $4`,
	},
} as const;

export type Question = keyof typeof QUESTIONS;
export const QUESTION_NAMES = Object.keys(QUESTIONS) as [Question, ...Question[]];
