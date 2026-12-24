import { Client } from "pg";

/**
 * Opens a connection, runs the work and always closes it. Each request gets its own: on Workers, a
 * connection opened in one request can't be used by another.
 */
export async function withDb<T>(connectionString: string, work: (client: Client) => Promise<T>): Promise<T> {
	const client = new Client({ connectionString, connectionTimeoutMillis: 10_000, query_timeout: 15_000 });
	// Without a listener, a dropped connection is an unhandled error that crashes the request.
	client.on("error", (error) => console.error("Database connection lost:", error.message));
	try {
		await client.connect();
		return await work(client);
	} finally {
		await client.end().catch((error: Error) => console.error("Closing the database connection failed:", error.message));
	}
}
