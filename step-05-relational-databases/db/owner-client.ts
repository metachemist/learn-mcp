import { Client } from "pg";

/** Connects as the database owner, for scripts on your machine only. The Worker never has this login. */
export async function connectAsOwner(): Promise<{ client: Client; url: URL }> {
	const value = process.env.DATABASE_OWNER_URL;
	if (!value) throw new Error("DATABASE_OWNER_URL is missing. Copy .env.example to .env.dev and fill it in.");
	if (!URL.canParse(value)) throw new Error("DATABASE_OWNER_URL is not a valid connection string.");
	const url = new URL(value);
	// The migration lock belongs to one connection, and Neon's pooler can switch connections between queries.
	if (url.hostname.includes("-pooler")) throw new Error("Use Neon's direct connection string: turn off Connection pooling.");
	// Check the server's certificate as well as encrypting. pg already treats Neon's "require" this way, with a warning.
	if (url.searchParams.get("sslmode") === "require") url.searchParams.set("sslmode", "verify-full");
	const client = new Client({ connectionString: url.href });
	client.on("error", (error) => console.error("Database connection lost:", error.message));
	await client.connect();
	return { client, url };
}
