Live MCP URL: https://learn-mcp-step-01.xixiii.workers.dev/mcp

# Step 01: Hello World, a minimal remote MCP server

## What I built
A remote MCP server on Cloudflare Workers, served at `/mcp` over Streamable HTTP, with no sign-in yet. It has two read-only tools:
- `greet`: takes a required `name` (1 to 100 characters) and returns a greeting.
- `get_time`: takes an optional IANA `timezone` (default UTC) and returns the current time. An unknown zone returns a clear error that tells the model how to fix its next call.

It works in Claude (`claude.png`) and in ChatGPT as a custom MCP server (`chatgpt.png`).

## Choices I made
- **Stateless on purpose.** The handler (`createMcpHandler`) is created once at module level. For every request, a factory builds a fresh `McpServer` and registers the tools. A request's data never lives in module scope, so any copy of the Worker can answer any request. The 2026-07-28 spec has no sessions or handshake, so there is nothing to remember between calls.
- **Proof, not just a claim.** A test sends 20 concurrent `tools/call` requests with different names and checks each reply has its own name. I also tried the mistake on purpose (one shared `McpServer` at module level): the concurrency test failed with HTTP 500 errors while the one-at-a-time tests still passed, so only the concurrent test catches it.
- **Tight schemas and honest annotations.** Inputs use Zod 4 (`z.object`). Both tools are `readOnlyHint: true`. `get_time` is not idempotent, because the answer changes every second.
- **Versions.** `@modelcontextprotocol/server` 2.4.0, the version the `agents` package lists as a peer dependency. I did not install the v1 `@modelcontextprotocol/sdk`.
- **No secrets.** Step 01 has none. `.dev.vars.example` is a placeholder.

## How to run, test and deploy
```bash
cd step-01-hello-world
nvm use 24        # Node 24.22.1 or later
npm install
npm run typecheck # cf workers types && type check
npm test          # 7 tests, in the Workers runtime
npm run dev       # local server at http://localhost:5173/mcp
npm run deploy    # cf deploy (needs `npx cf auth login` first)
```
Inspect with: `npx @modelcontextprotocol/inspector --cli <url>/mcp --transport http --method tools/list`

## Notes
- A brand-new workers.dev subdomain took a few minutes before its TLS certificate worked, so the first Inspector calls failed with an SSL handshake error and then succeeded.
- ChatGPT: added from chatgpt.com/plugins with **No authentication** on a free plan.

## Reflection
<!-- Write these three lines yourself, in your own words. They are part of the grade. -->
- What I learned:
- What was hard and how I got past it:
- What I will learn next on my own:
