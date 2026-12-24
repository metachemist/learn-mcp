import { randomBytes } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { connectAsOwner } from "./owner-client.ts";

// Gives app_reader a new random password and saves its connection string as DATABASE_URL in the
// git-ignored file named on the command line. The password is never printed.

const file = process.argv[2];
if (file !== ".dev.vars" && !file?.startsWith(".env.")) throw new Error("Name a git-ignored file: .dev.vars or .env.<name>.");

const { client, url } = await connectAsOwner();
try {
	// Hex only, so it is safe inside both the SQL string and the URL. ALTER ROLE can't take $1 parameters.
	const password = randomBytes(32).toString("hex");
	await client.query(`alter role app_reader with login password '${password}'`);

	url.username = "app_reader";
	url.password = password;
	// The Worker opens a connection per request, so it goes through Neon's pooler.
	url.hostname = url.hostname.replace(/^([^.]+)(\..*neon\.tech)$/, "$1-pooler$2");
	const existing = await readFile(file, "utf8").catch(() => "");
	const kept = existing.split("\n").filter((line) => line && !line.startsWith("DATABASE_URL="));
	await writeFile(file, [...kept, `DATABASE_URL=${url.href}`, ""].join("\n"), { mode: 0o600 });
	await chmod(file, 0o600); // writeFile sets the mode only on a new file
	console.log(`Saved DATABASE_URL for app_reader in ${file}.`);
} finally {
	await client.end();
}
