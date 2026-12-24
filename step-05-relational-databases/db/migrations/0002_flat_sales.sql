-- The customer's spreadsheet, exactly as messy as it arrived: one row per order line, with the customer's
-- and the product's details repeated on every row. The next migrations take it to 1NF, 2NF and 3NF.
--
-- The data is made up but the same on every database: md5 stands in for random numbers, so tests can
-- rely on it. It covers 1 December 2025 to 30 November 2026.

create schema staging;

create table staging.flat_sales (
	row_no         integer primary key,
	org_id         text not null, -- the company that owns the row, so compare_designs can't show it to another
	order_ref      text not null,
	order_date     date not null,
	customer_name  text not null,
	customer_email text not null,
	customer_city  text not null,
	product        text not null,
	category       text not null,
	unit_price     text not null, -- text, not a number: some cells hold several prices, such as "18.50; 6.75"
	quantity       text not null  -- the same problem
);

-- A repeatable "random" whole number from 0 to n - 1. pg_temp means it disappears with this connection.
create function pg_temp.pick(seed text, n integer) returns integer language sql immutable as
$$ select (('x' || substr(md5(seed), 1, 7))::bit(28)::integer) % n $$;

create temporary table source_customers (id integer, name text, email text, city text) on commit drop;
insert into source_customers values
	(0, 'Blue Harbor Grocers', 'orders@blueharbor.example', 'Karachi'),
	(1, 'Crescent Mini Mart', 'buying@crescentmart.example', 'Lahore'),
	(2, 'Sunrise Superstore', 'accounts@sunrise.example', 'Islamabad'),
	(3, 'Green Valley Foods', 'hello@greenvalley.example', 'Faisalabad'),
	(4, 'Corner Pantry', 'shop@cornerpantry.example', 'Karachi'),
	(5, 'Al Noor Traders', 'orders@alnoor.example', 'Multan'),
	(6, 'Metro Provisions', 'purchasing@metroprovisions.example', 'Lahore'),
	(7, 'Hilltop General Store', 'info@hilltopstore.example', 'Peshawar'),
	(8, 'Riverside Cafe', 'kitchen@riversidecafe.example', 'Sialkot'),
	(9, 'Daily Needs', 'orders@dailyneeds.example', 'Rawalpindi'),
	(10, 'Pearl Hotel Supplies', 'stores@pearlsupplies.example', 'Karachi'),
	(11, 'Old Town Bakery', 'baker@oldtownbakery.example', 'Hyderabad'),
	(12, 'Family Choice Mart', 'office@familychoice.example', 'Quetta'),
	(13, 'Campus Canteen', 'manager@campuscanteen.example', 'Islamabad');

create temporary table source_products (id integer, name text, category text, price numeric(10, 2), popularity integer) on commit drop;
insert into source_products values
	(0, 'Basmati Rice 5kg', 'Grains', 18.50, 1),
	(1, 'Whole Wheat Flour 10kg', 'Grains', 14.00, 2),
	(2, 'Red Lentils 1kg', 'Grains', 3.25, 3),
	(3, 'Rolled Oats 1kg', 'Grains', 4.10, 5),
	(4, 'Black Tea 500g', 'Beverages', 6.75, 1),
	(5, 'Green Tea 100 bags', 'Beverages', 5.50, 4),
	(6, 'Mango Juice 1L', 'Beverages', 2.40, 2),
	(7, 'Instant Coffee 200g', 'Beverages', 9.80, 3),
	(8, 'Sunflower Oil 5L', 'Cooking', 16.25, 2),
	(9, 'Tomato Paste 800g', 'Cooking', 2.95, 3),
	(10, 'Garam Masala 200g', 'Cooking', 3.60, 4),
	(11, 'Sea Salt 1kg', 'Cooking', 1.20, 4),
	(12, 'Dish Soap 1L', 'Household', 3.15, 3),
	(13, 'Laundry Powder 3kg', 'Household', 11.40, 3),
	(14, 'Paper Towels 6 pack', 'Household', 7.20, 5),
	(15, 'Dates 1kg', 'Snacks', 8.90, 3),
	(16, 'Roasted Almonds 500g', 'Snacks', 12.60, 4),
	(17, 'Potato Chips 12 pack', 'Snacks', 5.95, 2);

with orders as (
	select
		n,
		'SO-' || 1001 + n as order_ref,
		date '2025-12-01' + n * 365 / 480 as order_date,
		-- Campus Canteen (13) bought once only. The delete anomaly uses it. Taking the smaller of two
		-- picks makes the first customers in the list buy more often, as in a real business.
		case when n = 300 then 13 else least(pg_temp.pick('customer a' || n, 13), pg_temp.pick('customer b' || n, 13)) end as customer_id,
		case when n = 300 then 1 else 1 + pg_temp.pick('lines' || n, 4) end as line_count
	from generate_series(0, 479) as n
),
lines as (
	select
		o.n, o.order_ref, o.order_date, c.name as customer_name, c.email,
		-- Blue Harbor Grocers moved on 1 August. For two months, some rows were still typed with the old city.
		case
			when c.id = 0 and o.order_date >= date '2026-10-01' then 'Lahore'
			when c.id = 0 and o.order_date >= date '2026-08-01' and pg_temp.pick('city typed' || o.n, 2) = 0 then 'Lahore'
			else c.city
		end as city,
		p.name as product, p.category,
		-- A third of the products went up by 8% on 1 July, so the price at the time of sale matters.
		case when p.id % 3 = 0 and o.order_date >= date '2026-07-01' then round(p.price * 1.08, 2) else p.price end as price,
		1 + pg_temp.pick('quantity' || o.n || ':' || p.id, 12) as quantity,
		p.position
	from orders o
	join source_customers c on c.id = o.customer_id
	cross join lateral (
		select sp.*, row_number() over (order by pg_temp.pick('product' || o.n || ':' || sp.id, 1000) * sp.popularity, sp.id) as position
		from source_products sp
	) p
	where p.position <= o.line_count
),
typed_rows as (
	-- On every 60th order or so, whoever typed it squeezed all the products into one row.
	select n, order_ref, order_date, customer_name, email, city, position, product, category, price::text as price, quantity::text as quantity
	from lines
	where n % 60 <> 7
	union all
	select n, order_ref, order_date, customer_name, email, city, 1,
		string_agg(product, '; ' order by position), string_agg(category, '; ' order by position),
		string_agg(price::text, '; ' order by position), string_agg(quantity::text, '; ' order by position)
	from lines
	where n % 60 = 7
	group by n, order_ref, order_date, customer_name, email, city
)
insert into staging.flat_sales
select row_number() over (order by n, position), 'demo', order_ref, order_date, customer_name, email, city, product, category, price, quantity
from typed_rows;

grant usage on schema staging to app_reader;
grant select on staging.flat_sales to app_reader;
