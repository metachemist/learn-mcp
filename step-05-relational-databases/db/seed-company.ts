import { copyDemoTo } from "./copy-demo.ts";
import { connectAsOwner } from "./owner-client.ts";

const orgId = process.argv[2]?.trim();
if (!orgId) throw new Error("Give your company's ID, for example: npm run db:seed:dev -- <company-id>");

const { client, url } = await connectAsOwner();
try {
	console.log(`Copying the demo sales into company ${orgId} on ${url.hostname}`);
	console.table(await copyDemoTo(client, orgId));
} finally {
	await client.end();
}
