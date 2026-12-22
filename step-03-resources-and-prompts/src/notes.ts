import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Tool names, descriptions and schemas are prompts: the model reads them to decide what to call.
// So each description says what the tool does AND when to use it, and the names use the words a
// sales rep would say ("list my notes", "save a note").
//
// Notes live in Workers KV (the NOTES binding), never in the Worker's memory, because Cloudflare may
// answer the next call from a different copy of the Worker. Keys are `note:<id>`. Step 04 will make
// them per-user; no user or company ID is ever taken from tool input.

export const KEY_PREFIX = "note:";
export const keyFor = (id: string) => `${KEY_PREFIX}${id}`;

const noteId = z
	.uuid("id must be a note id exactly as returned by list_notes or create_note")
	.describe("The note's id, copied from list_notes or create_note.");

const noteSummary = z.object({
	id: z.string(),
	title: z.string(),
	createdAt: z.string().describe("ISO 8601 timestamp."),
});

const noteFull = noteSummary.extend({ body: z.string() });
export type StoredNote = z.infer<typeof noteFull>;

const listInput = z.object({
	limit: z.number().int().min(1).max(50).default(20).describe("How many notes to return, 1 to 50. Default 20."),
	cursor: z
		.string()
		.max(512)
		.optional()
		.describe("Leave out for the first page. To get the next page, pass the nextCursor from the previous result."),
});
const listOutput = z.object({
	notes: z.array(noteSummary),
	nextCursor: z.string().optional().describe("Present when more notes exist. Pass it as cursor to continue."),
});

const getInput = z.object({ id: noteId });
const createInput = z.object({
	title: z.string().trim().min(1).max(100).describe("A short title, for example 'Karachi Foods: price list'."),
	body: z.string().trim().min(1).max(2000).describe("The note text, up to 2000 characters."),
});
const deleteInput = z.object({ id: noteId });
const deleteOutput = z.object({ deleted: z.literal(true), id: z.string() });

/** A recoverable error: it says what went wrong and what to do next, instead of throwing. */
const problem = (text: string) => ({ isError: true as const, content: [{ type: "text" as const, text }] });

/**
 * Registers the four notes tools on a fresh server. Called once per request.
 * onNotesChanged runs after a note is created or deleted, so the server can tell clients that the
 * resource list changed.
 */
export function registerNotesTools(server: McpServer, kv: KVNamespace, onNotesChanged: () => void = () => {}): void {
	server.registerTool(
		"list_notes",
		{
			title: "List notes",
			description:
				"List the saved account notes, newest first, with only their id, title and date (not the full text). Use this when the user asks what notes exist, or to find a note's id before reading or deleting it. Use get_note to read one note in full.",
			inputSchema: listInput,
			outputSchema: listOutput,
			annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		},
		async ({ limit, cursor }) => {
			// Metadata holds the title and date, so listing never has to read every note's full text.
			const page = await kv.list<{ title: string; createdAt: string }>({
				prefix: KEY_PREFIX,
				limit,
				cursor,
			});
			const notes = page.keys
				.map((key) => ({
					id: key.name.slice(KEY_PREFIX.length),
					title: key.metadata?.title ?? "(untitled)",
					createdAt: key.metadata?.createdAt ?? "",
				}))
				.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
			const output = { notes, ...(page.list_complete ? {} : { nextCursor: page.cursor }) };
			const summary = notes.length
				? notes.map((n) => `${n.id}: ${n.title}`).join("\n")
				: "There are no notes yet. Use create_note to save one.";
			return {
				content: [{ type: "text", text: page.list_complete ? summary : `${summary}\n(more notes: pass nextCursor)` }],
				structuredContent: output,
			};
		},
	);

	server.registerTool(
		"get_note",
		{
			title: "Read a note",
			description:
				"Read one saved note in full (title, text and date) by its id. Use this after list_notes when the user wants to see what a note says.",
			inputSchema: getInput,
			outputSchema: noteFull,
			annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		},
		async ({ id }) => {
			const note = await kv.get<StoredNote>(keyFor(id), "json");
			if (!note) return problem(`No note with id ${id}. Call list_notes to see the ids that exist.`);
			return { content: [{ type: "text", text: `${note.title}\n\n${note.body}` }], structuredContent: note };
		},
	);

	server.registerTool(
		"create_note",
		{
			title: "Save a note",
			description:
				"Save a new account note, for example a call summary or a reminder about a customer. Use this when the user asks to write down, save, remember or jot something. It returns the new note's id. Each call creates another note, so don't call it twice for the same text.",
			inputSchema: createInput,
			outputSchema: noteSummary,
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async ({ title, body }) => {
			const note: StoredNote = { id: crypto.randomUUID(), title, body, createdAt: new Date().toISOString() };
			await kv.put(keyFor(note.id), JSON.stringify(note), {
				metadata: { title: note.title, createdAt: note.createdAt },
			});
			onNotesChanged();
			const summary = { id: note.id, title: note.title, createdAt: note.createdAt };
			return { content: [{ type: "text", text: `Saved note "${note.title}" with id ${note.id}.` }], structuredContent: summary };
		},
	);

	server.registerTool(
		"delete_note",
		{
			title: "Delete a note",
			description:
				"Permanently delete one note by its id. Use this only when the user clearly asks to delete or remove a note. It cannot be undone, so if the user didn't give an exact note, call list_notes first and confirm which one.",
			inputSchema: deleteInput,
			outputSchema: deleteOutput,
			// destructiveHint lets the host ask the user before running it.
			annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
		},
		async ({ id }) => {
			// KV deletes are silent when the key is missing, so check first to give the model a clear error.
			const existing = await kv.get(keyFor(id));
			if (existing === null) return problem(`No note with id ${id}, so nothing was deleted. Call list_notes to see the ids that exist.`);
			await kv.delete(keyFor(id));
			onNotesChanged();
			return { content: [{ type: "text", text: `Deleted note ${id}.` }], structuredContent: { deleted: true as const, id } };
		},
	);
}
