-- The login the MCP server uses. It can read the tables later migrations grant to it, and change nothing,
-- so even a bug in a tool can't edit or delete sales data.
-- It can't log in yet: `npm run db:reader` gives it a password, which must never be in a committed file.
-- Roles belong to the whole Postgres server, not one database, so it may already exist.
do $$
begin
	if not exists (select from pg_roles where rolname = 'app_reader') then
		create role app_reader nologin;
	end if;
end
$$;
