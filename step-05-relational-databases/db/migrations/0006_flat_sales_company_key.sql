-- Migration 0002 made row_no alone the key, so two companies couldn't both have a row 1. Like every other
-- key, it needs the company in it.
alter table staging.flat_sales drop constraint flat_sales_pkey, add primary key (org_id, row_no);
