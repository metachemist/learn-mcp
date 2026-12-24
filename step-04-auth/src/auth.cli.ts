import { DatabaseSync } from "node:sqlite";
import { createAuth } from "./auth.ts";

// Used only by `npm run auth:generate`, never by the Worker. The generator can't read a D1 binding, so
// this builds the same auth settings on an empty in-memory SQLite database.
export const auth = createAuth({
	database: new DatabaseSync(":memory:"),
	secret: "schema-generation-only-not-a-real-secret",
	baseURL: "http://localhost:5173",
});
