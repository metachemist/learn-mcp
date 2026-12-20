# Step 00: Readiness check results

Date: 2026-12-12. Not graded; this records where I am before building.

## Environment
- Node: 24.24.0 (installed with nvm; the first version, 24.13.0, was too old for the MCP Inspector, which needs 24.22.1 or later)
- npm: 11.21.0, git: 2.43.0
- Cloudflare CLI: `npx cf --version` printed 1.1.0
- OS: Linux. GitHub Desktop is not available, so I use git on the command line (the bootcamp's fallback).

## The seven checks
| Check | Result | What I said, in my own words |
| --- | --- | --- |
| 1. Git and GitHub | Pass | I can read a diff, commit, tag and push from the terminal |
| 2. The terminal | Pass | A variable set with `export` exists only in that terminal window, so a new window prints nothing |
| 3. Reading TypeScript | Mostly, then pass on retake | First try: I missed that the function returned a greeting string. Retake on `checkStock` (2026-12-20): I misread what `await` does at first, then understood it waits for the promise, and that an `async` function always returns a `Promise` |
| 4. HTTP, JSON and APIs | Pass | A JSON object is key-value pairs; 404 means not found |
| 5. SQL basics | Pass, after a retry, then pass on retake | First try: `select total from orders where total > 100`. The filter is right, but `SELECT *` returns whole rows. Retake (2026-12-20): `JOIN` + `GROUP BY` gave `Karachi Foods 500` once I worked through it; the `COUNT(*)` follow-up (Karachi 2, Lahore 1) was right |
| 6. Keeping secrets safe | Pass, after a correction | Local secrets go in `.dev.vars` (not `.env`), deployed ones through `cf workers secrets update`, and never in git or in chats |
| 7. Claude project | Pass | The project has the folder and fork, and Claude is told never to commit or push |

## Gaps to close
- Retaken on 2026-12-20 with the README tests (`checkStock`, and the customers and orders join). Book sections 13.1 and 19.3 are still worth re-reading. I still slip on the *contents* of a return type (a `Promise` of an object, not of a string), so I will read the type after `):` first when I read Claude's code.
- `SELECT *` returns every column, which is wasteful, can expose private data and floods a model's context. I will name the columns I need.

## Risk for the steps ahead
- My free ChatGPT plan does not let me add a custom MCP server. I will recheck its settings. If it stays unavailable, I will test in Claude and the MCP Inspector and record this honestly in each step's `NOTES.md`, with no invented ChatGPT screenshots.
