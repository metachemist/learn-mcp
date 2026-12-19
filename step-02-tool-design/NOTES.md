Live MCP URL: https://learn-mcp-step-02.xixiii.workers.dev/mcp

# Step 02: Designing good tools

## What I built
Step 01's server, copied and renamed (`learn-mcp-step-02`), with the demo tools replaced by a notes toolset stored in Workers KV (binding `NOTES`, namespace `learn-mcp-step-02-notes`):
- `list_notes`: newest first, id, title and date only, with a `limit` (1 to 50) and a `cursor` so a long list can't flood the model's context.
- `get_note`: one note in full, by id.
- `create_note`: `title` (1 to 100 characters) and `body` (1 to 2000), returns the new id.
- `delete_note`: by id, marked `destructiveHint: true` so a host can ask before running it.

`COMPARISON.md` and `src/bad-design.ts` compare a deliberately bad tool with the good one (the bad one is never registered).

## Choices I made
- **KV, not memory.** Cloudflare may answer the next call from a different copy of the Worker, so notes in memory would vanish. KV is eventually consistent (a change can take up to a minute to appear elsewhere), which is fine for notes. Business data moves to Postgres in step 5.
- **Names and descriptions are prompts.** Each description says what the tool does and when to use it, in the words a sales rep says ("save", "list", "delete"). `delete_note` tells the model to confirm which note first.
- **Tight schemas.** Zod 4 `z.object` for every input and output. Ids must be UUIDs, so a made-up id fails early with a message that points to `list_notes`.
- **Recoverable errors.** A missing note returns `isError: true` with what to do next instead of throwing.
- **No user or company in tool input.** Keys are `note:<id>` for now. Step 04 will scope them to the signed-in user.
- **Tests.** 10 tests in the Workers runtime, including 20 concurrent `create_note` calls that are each read back under their own id. I raised vitest's timeout to 30 seconds in this step only, because on my busy laptop 20 concurrent calls passed the default 5 seconds (Step 01's identical test failed the same way when I re-ran it under load).

## How to run, test and deploy
```bash
cd step-02-tool-design
nvm use 24
npm install
npm run typecheck
npm test
npm run dev      # http://localhost:5173/mcp
npm run deploy   # cf deploy
```

## Notes
- I created the KV namespace with `npx cf kv namespaces create --title learn-mcp-step-02-notes` and put its id in `cloudflare.config.ts` (a resource id, not a secret).
- Claude's free plan allows one custom connector, so I removed or turned off the Step 01 connector before adding this one.
- **Client results.** I ran five natural prompts that don't name any tool ("Jot down…", "What notes have I saved so far?", "What did I write about Karachi Foods?", "Get rid of the Karachi Foods note.", "Remember to call Lahore Traders…"). Claude picked the right tool every time without help (`claude-1.png` to `claude-5.png`; `claude.png` is a copy of the first). ChatGPT at first did not call the server by itself, and only worked when I mentioned the plugin with `@`. The tool list and descriptions looked fine from the server side (I checked what the live server returns), so I changed the plugin's name and description in ChatGPT from "MCP Step-02" to "MCP Step-02 Account Notes" with a one-line description of what it is for. In a new chat with no mention, ChatGPT then picked the right tool for all five prompts (`chatgpt-1.png` to `chatgpt-6.png`; `chatgpt.png` is a copy of the fourth). I can't be sure the rename alone fixed it, because I also started a fresh chat. The lesson I take from it: in ChatGPT the plugin's own name and description matter as much as the tool descriptions.
- Delete confirmation differs by client. ChatGPT asked "Allow ChatGPT to use MCP Step-02 Account Notes? Permanently delete the specified account note" (Always allow, Deny, Allow once) before `delete_note` ran, which is what `destructiveHint: true` is for (`chatgpt.png`). Claude ran `delete_note` without asking. The hint only tells the client the tool is destructive, and each client decides what to do. Server-side confirmations come in step 16.

## Reflection
- What I learned: A model can pick the right tool from a plain request like "Jot down…" without me naming the tool, as long as the tool's name and description say clearly what it does and when to use it. I also learned that ChatGPT is stricter than Claude about using a custom MCP server, so the plugin needs a proper name and description before ChatGPT will call the tools on its own.
- What was hard and how I got past it: ChatGPT would not call my tools unless I mentioned the plugin with `@`, even though Claude used them without any help. I got past it by giving the plugin a clearer name and a description of what it is for ("Account Notes"), then testing again in a new chat without the mention.
- What I will learn next on my own: How to use resources and prompts in MCP servers, which is step 3.

 