import type { Caller } from "./caller.ts";

// The only file that touches notes in Workers KV. A store is made for one verified caller and adds
// their company and user ID to every key, so a tool or resource can't reach anyone else's notes:
// it only ever passes a note id. Even a guessed id leads to a key under the caller's own prefix.
//
// Key: org:<orgId>:user:<userId>:note:<noteId>

export type NoteSummary = { id: string; title: string; createdAt: string };
export type StoredNote = NoteSummary & { body: string };
export type NoteStore = ReturnType<typeof noteStoreFor>;

export function noteStoreFor(kv: KVNamespace, caller: Caller) {
	const prefix = `org:${caller.orgId}:user:${caller.userId}:note:`;
	const keyFor = (id: string) => `${prefix}${id}`;

	return {
		/** One page of the caller's notes, newest first within the page. */
		async list(limit: number, cursor?: string): Promise<{ notes: NoteSummary[]; nextCursor?: string }> {
			// Metadata holds the title and date, so listing never has to read every note's full text.
			const page = await kv.list<{ title: string; createdAt: string }>({ prefix, limit, cursor });
			const notes = page.keys
				// The cursor comes from tool input, so don't rely on it staying inside this caller's prefix.
				.filter((key) => key.name.startsWith(prefix))
				.map((key) => ({
					id: key.name.slice(prefix.length),
					title: key.metadata?.title ?? "(untitled)",
					createdAt: key.metadata?.createdAt ?? "",
				}))
				.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
			return { notes, ...(page.list_complete ? {} : { nextCursor: page.cursor }) };
		},

		get: (id: string) => kv.get<StoredNote>(keyFor(id), "json"),

		save: (note: StoredNote) =>
			kv.put(keyFor(note.id), JSON.stringify(note), { metadata: { title: note.title, createdAt: note.createdAt } }),

		delete: (id: string) => kv.delete(keyFor(id)),
	};
}
