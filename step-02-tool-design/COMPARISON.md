# A bad tool and a good tool, side by side

The bad tool is `do_note` in `src/bad-design.ts` (never registered). The good one is `create_note` in `src/notes.ts`.

| | Bad: `do_note` | Good: `create_note` |
| --- | --- | --- |
| **Name** | `do_note` says nothing about the action. A user who says "save a note" shares no words with it, and a client that searches tool names would never find it. | `create_note` uses the verb and noun a user says. |
| **Description** | None. The model has to guess. | Says what it does, when to use it, and warns that each call makes another note. |
| **Input** | `action: string` and `data: any`. The model must guess whether "add", "new" or "delete" is right, and any shape is accepted. | `title` (1 to 100 characters) and `body` (1 to 2000), so a bad call fails early with a clear message. |
| **One tool or many** | One tool both writes and deletes, so the host can't treat a harmless save differently from a delete. | Four tools, each with one job and its own annotations. |
| **Annotations** | None, so the host can't tell that `delete` destroys data. | `readOnlyHint` on the reads, `destructiveHint: true` on `delete_note`, so a host can ask first. |
| **Output** | The text "ok". The model doesn't learn the note's id, so it can't read or delete it later. | A short summary plus structured content with the new `id`. |
| **Key** | `Date.now()`, which can collide when two notes are saved in the same millisecond. | A random UUID. |
| **Errors** | None are designed. | A missing note returns a plain message that says to call `list_notes`. |

## Why the good one gets called correctly more often
The model never reads the code. It picks a tool from the **name, description and schema** alone. The good tool gives it words that match what the user says, a clear rule for when to use it, and an input it can fill in without guessing. The bad tool gives it almost nothing, so it either skips the tool or calls it with a wrong `action`.
