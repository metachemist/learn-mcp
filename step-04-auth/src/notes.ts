import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { NoteStore, StoredNote } from "./note-store.ts";

// Tool names, descriptions and schemas are prompts: the model reads them to decide what to call.
// So each description says what the tool does AND when to use it, and the names use the words a
// sales rep would say ("list my notes", "save a note").
//
// Notes live in Workers KV, never in the Worker's memory, because Cloudflare may answer the next call
// from a different copy of the Worker. The tools get a store that holds only the caller's own notes
// (note-store.ts), and no user or company ID is ever taken from tool input.

const noteId = z
	.uuid("id must be a note id exactly as returned by list_notes or create_note")
	.describe("The note's id, copied from list_notes or create_note.");

const noteSummary = z.object({
	id: z.string(),
	title: z.string(),
	createdAt: z.string().describe("ISO 8601 timestamp."),
});

const noteFull = noteSummary.extend({ body: z.string() });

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
 * Step 03 also announced "the resource list changed" after each write. That notice goes to every
 * connected client, whoever they are, so with private notes it would show strangers when someone is
 * active. Clients read the list again anyway.
 */
export function registerNotesTools(server: McpServer, store: NoteStore): void {
	server.registerTool(
		"list_notes",
		{
			title: "List notes",
			description:
				"List the user's own saved account notes, newest first, with only their id, title and date (not the full text). Use this when the user asks what notes exist, or to find a note's id before reading or deleting it. Use get_note to read one note in full.",
			inputSchema: listInput,
			outputSchema: listOutput,
			annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		},
		async ({ limit, cursor }) => {
			const page = await store.list(limit, cursor);
			const { notes } = page;
			const summary = notes.length
				? notes.map((n) => `${n.id}: ${n.title}`).join("\n")
				: "There are no notes yet. Use create_note to save one.";
			return {
				content: [{ type: "text", text: page.nextCursor ? `${summary}\n(more notes: pass nextCursor)` : summary }],
				structuredContent: page,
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
			const note = await store.get(id);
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
			await store.save(note);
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
			const existing = await store.get(id);
			if (existing === null) return problem(`No note with id ${id}, so nothing was deleted. Call list_notes to see the ids that exist.`);
			await store.delete(id);
			return { content: [{ type: "text", text: `Deleted note ${id}.` }], structuredContent: { deleted: true as const, id } };
		},
	);
}
