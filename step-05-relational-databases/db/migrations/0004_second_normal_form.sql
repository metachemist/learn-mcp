-- SECOND NORMAL FORM: every fact depends on the whole key, not on part of it.
--
-- The key of sales_1nf is (org_id, order_ref, product). What breaks the rule:
--   order_date, customer_name, customer_email, customer_city depend on the order only
--   category depends on the product only
-- The fix: facts about the order move to an orders table, facts about the product to a products table,
-- and the order line keeps only what needs both: quantity, and the price paid.

create table staging.orders_2nf (
	org_id         text not null,
	order_ref      text not null,
	order_date     date not null,
	customer_name  text not null,
	customer_email text not null,
	customer_city  text not null,
	primary key (org_id, order_ref)
);

-- DISTINCT leaves one row per order. If two lines of an order disagreed (say, on the date), two rows
-- would remain and the primary key would stop the migration.
insert into staging.orders_2nf
select distinct org_id, order_ref, order_date, customer_name, customer_email, customer_city
from staging.sales_1nf;

create table staging.products_2nf (
	org_id     text not null,
	product    text not null,
	category   text not null,
	list_price numeric(10, 2) not null check (list_price >= 0),
	primary key (org_id, product)
);

-- The spreadsheet has no price list, so today's price is taken from each product's latest sale.
-- DISTINCT ON keeps the first row for each product, and ORDER BY makes the latest sale come first.
insert into staging.products_2nf
select distinct on (org_id, product) org_id, product, category, unit_price
from staging.sales_1nf
order by org_id, product, order_date desc, order_ref desc;

create table staging.order_items_2nf (
	org_id     text not null,
	order_ref  text not null,
	product    text not null,
	unit_price numeric(10, 2) not null check (unit_price >= 0),
	quantity   integer not null check (quantity > 0),
	primary key (org_id, order_ref, product),
	foreign key (org_id, order_ref) references staging.orders_2nf,
	foreign key (org_id, product) references staging.products_2nf
);

insert into staging.order_items_2nf
select org_id, order_ref, product, unit_price, quantity from staging.sales_1nf;
