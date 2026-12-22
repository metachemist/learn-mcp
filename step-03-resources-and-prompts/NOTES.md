Live MCP URL: https://learn-mcp-step-03.xixiii.workers.dev/mcp

# Step 03: Resources and prompts


## What I built
Step 02's notes server, copied and renamed (`learn-mcp-step-03`, KV namespace `learn-mcp-step-03-notes`), plus:
- **Resource template `note://{id}`** (`src/resources.ts`). `resources/list` shows the 50 newest notes, and a client can read any note by its id. A bad or missing id returns a "resource not found" error. Reading changes nothing.
- **Prompt `summarize_notes`** (`src/prompts.ts`) with an optional `tag` (max 50 characters). Its message tells the model to use `list_notes` and `get_note`.
- **List-changed notification.** `create_note` and `delete_note` call `handler.notify.resourcesChanged()` after they write.
- 19 tests in the Workers runtime (9 new, in `test/resources.test.ts`).

## Watching the notification arrive
Two curl commands against `npm run dev` (port 5173): one holds a `subscriptions/listen` stream open, and the other calls `create_note`. The first printed an acknowledgement, then `notifications/resources/list_changed`. The notice only reaches clients with an open listen stream on the same Worker instance, because the default event bus is in memory. That is fine here, because clients re-list resources anyway. A shared bus would be needed for delivery across instances.

## What each client shows
- **Claude (claude.ai):** `claude.png` is the `+` menu, then Plugins, then Connectors, with "Account Notes (Step 03)" switched on. The menu has only the connector's on/off switch. No resources or prompts are listed, and the slash menu didn't list them either. The connector's tools did work in an earlier chat.
- **ChatGPT:** `chatgpt.png` is the `+` menu. It lists "Account Notes" (the Step 03 connector) as a plugin only, with no resources or prompts.
- **MCP Inspector (against the live URL):** `inspector-resources.png` shows the four notes under URIs, the `note://{id}` template, and one note read as `text/plain`. `inspector-prompt.png` shows `summarize_notes` run, and the message it returns.
- So the server advertises tools, resources and prompts correctly (`listChanged: true`), and the Inspector was the client that showed them. The step allows this where a client doesn't show resources or prompts.

## Why prompts are rarely used today, and how a skill differs

- A prompt is picked by the **user**, usually from a slash menu, and only when they remember it exists. Clients show prompts in different ways (or not at all), and a prompt is only a message that starts a chat.
- A skill served over MCP (step 10) is **loaded by the model** when the task needs it, so nobody has to find it in a menu. It carries a full procedure, not one opening message, and it works the same way in any client that supports skills.
- That is why `summarize_notes` stays small: it is a way to see how prompts work, and the notes tools do the real work.

## Tool, resource or prompt?
| Feature | Primitive | Why |
| --- | --- | --- |
| `list_notes` | Tool | The model decides when to look, and it chooses `limit` and `cursor`. |
| `get_note` | Tool | The model passes an id it found. This is the portable route to a note's text, because clients differ in how they show resources. |
| `create_note` | Tool | It writes data, so the model's call must carry annotations the host can see. |
| `delete_note` | Tool | It destroys data (`destructiveHint: true`), so the host can ask first. |
| `note://{id}` | Resource | A note is data at an address that the user or app attaches to a chat. Reading changes nothing. |
| `summarize_notes` | Prompt | A person starts a repeated task from a menu, with one optional argument. |

**What I would move:** nothing needs to move. `get_note` and `note://{id}` return the same data on purpose. If I added "search notes for a word", that would be a tool, because the model chooses the word. A "weekly review procedure" with several steps should become a skill in step 10, not a bigger prompt.

## Practice questions
Practice: 1 D, 2 A, 3 B, 4 C, 5 D, 6 A, 7 B, 8 C, 9 D, 10 B, 11 C, 12 B, 13 A, 14 D, 15 A


## Reflection
- What I learned: Tools are chosen by the model, resources are attached by the app or the user, and prompts are picked by the user. Each app shows resources and prompts differently, so my server keeps a tool (`get_note`) that reaches the same data. A resource is only for reading, because an app can attach it many times without asking, so anything that changes data must be a tool.
- What was hard and how I got past it: I expected to type a slash in Claude and see my resources and prompt, but they never showed up. I checked the server with the MCP Inspector and it listed and read everything, so the server was right and the apps just don't show them yet.
- What I will learn next on my own: How to work with resources and prompts in more depth, and which apps show them.
