-- FIRST NORMAL FORM: every cell holds one value.
--
-- What breaks it: product, category, unit_price and quantity, on the rows where several products were
-- squeezed into one cell ("Black Tea 500g; Dates 1kg").
-- The fix: one row per product. The spreadsheet itself stays as it is, so compare_designs can use it.

create table staging.sales_1nf (
	org_id         text not null,
	order_ref      text not null,
	order_date     date not null,
	customer_name  text not null,
	customer_email text not null,
	customer_city  text not null,
	product        text not null,
	category       text not null,
	-- Real numbers now that a cell holds one value, so Postgres can add them up and refuse bad ones.
	unit_price     numeric(10, 2) not null check (unit_price >= 0),
	quantity       integer not null check (quantity > 0),
	-- An order lists each product once, so these columns together identify a row. The company comes
	-- first, because two companies may both have an order SO-1001.
	primary key (org_id, order_ref, product)
);

-- string_to_array cuts a cell at each "; ". unnest turns the four lists into rows, matching them by
-- position: first product with first price, and so on. If one list were shorter, the gap would be null
-- and NOT NULL would stop the migration, so a badly typed row can't slip through.
insert into staging.sales_1nf
select
	f.org_id, f.order_ref, f.order_date, f.customer_name, f.customer_email, f.customer_city,
	item.product, item.category, item.unit_price::numeric, item.quantity::integer
from staging.flat_sales as f
cross join lateral unnest(
	string_to_array(f.product, '; '),
	string_to_array(f.category, '; '),
	string_to_array(f.unit_price, '; '),
	string_to_array(f.quantity, '; ')
) as item (product, category, unit_price, quantity);
