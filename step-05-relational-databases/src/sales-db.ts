import type { Caller } from "./caller.ts";
import { withDb } from "./db.ts";

type Value = string | number | null;
export type Row = Record<string, Value>;
/** Runs one fixed query. $1 is always the caller's company, and the values given here start at $2. */
export type SalesQuery = <T extends Row = Row>(sql: string, ...values: Value[]) => Promise<T[]>;
export type SalesDb = ReturnType<typeof salesDbFor>;

/**
 * The only way tools reach the sales database. It is made for one verified caller and puts their company
 * in $1 of every query, so a tool never handles a company ID and can't be talked into using another one.
 * The SQL must still filter by $1: until step 6 adds row-level security, the tests are what check that.
 */
export function salesDbFor(connectionString: string, caller: Caller) {
	return <T>(work: (query: SalesQuery) => Promise<T>): Promise<T> =>
		withDb(connectionString, (client) =>
			work(async <R extends Row>(sql: string, ...values: Value[]) => (await client.query<R>(sql, [caller.orgId, ...values])).rows),
		);
}
