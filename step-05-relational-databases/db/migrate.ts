import { connectAsOwner } from "./owner-client.ts";
import { runMigrations } from "./run-migrations.ts";

const { client, url } = await connectAsOwner();
try {
	console.log(`Migrating ${url.hostname}${url.pathname}`);
	const ran = await runMigrations(client);
	console.log(ran.length ? `Applied:\n  ${ran.join("\n  ")}` : "Nothing to apply.");
} finally {
	await client.end();
}
