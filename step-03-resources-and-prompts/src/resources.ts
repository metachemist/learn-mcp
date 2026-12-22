import { ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { KEY_PREFIX, keyFor, type StoredNote } from "./notes.ts";

// A resource is data at an address that the APP or USER chooses to attach (a tool is chosen by the
// model). Reading one must change nothing: a client may read it any number of times. Anything that
// writes stays a tool.

const idSchema = z.uuid();

// resources/list shows only the newest notes. The template below still lets a client read ANY note
// by its id, which is why a template exists: it covers resources that are too many to list.
const LIST_LIMIT = 50;

/** Registers `note://{id}` on a fresh server. Called once per request, like the tools. */
export function registerNoteResources(server: McpServer, kv: KVNamespace): void {
	server.registerResource(
		"note",
		new ResourceTemplate("note://{id}", {
			list: async () => {
				// KV metadata holds the title and date, so listing never reads every note's full text.
				const page = await kv.list<{ title: string; createdAt: string }>({ prefix: KEY_PREFIX, limit: 1000 });
				const newest = page.keys
					.map((key) => ({
						id: key.name.slice(KEY_PREFIX.length),
						title: key.metadata?.title ?? "(untitled)",
						createdAt: key.metadata?.createdAt ?? "",
					}))
					.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
					.slice(0, LIST_LIMIT);
				return {
					resources: newest.map((n) => ({
						uri: `note://${n.id}`,
						name: n.title,
							// Without its own title, the SDK shows the template's "Account note" for every note.
							title: n.title,
						description: `Account note saved ${n.createdAt}`,
						mimeType: "text/plain",
					})),
				};
			},
		}),
		{
			title: "Account note",
			description: "One saved account note. Attach it to a chat to give the model the note's full text.",
			mimeType: "text/plain",
		},
		async (uri, variables) => {
			// A URI is an address, not a permission. Step 04 adds the check that the caller may read this note.
			const id = idSchema.safeParse(variables.id);
			if (!id.success) throw new ResourceNotFoundError(uri.href, "A note id looks like 3f2b8c1e-.... Pick a note from the resource list.");
			const note = await kv.get<StoredNote>(keyFor(id.data), "json");
			if (!note) throw new ResourceNotFoundError(uri.href, `No note with id ${id.data}.`);
			return {
				contents: [{ uri: uri.href, mimeType: "text/plain", text: `${note.title}\n\n${note.body}` }],
			};
		},
	);
}
