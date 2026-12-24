import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { createAuth } from "./auth.ts";
import { callerFrom, resolveCaller, toAuthInfo } from "./caller.ts";
import { registerMemberTools } from "./members.ts";
import { noteStoreFor } from "./note-store.ts";
import { registerNotesTools } from "./notes.ts";
import { handlePage, PAGE_PATHS } from "./pages.ts";
import { registerNotePrompts } from "./prompts.ts";
import { registerNoteResources } from "./resources.ts";

// The handler is created once, when the Worker starts. It holds no request data, so sharing it is safe.
// For every request it calls this factory, which builds a brand-new McpServer. The notes themselves are
// in Workers KV (env.NOTES), so any copy of the Worker can serve them (book lesson 17.4).
const handler = createMcpHandler(({ authInfo }) => {
	// Stops here if the request has no verified caller, even if a routing mistake let it through.
	const caller = callerFrom(authInfo);
	const notes = noteStoreFor(env.NOTES, caller);
	const server = new McpServer({ name: "learn-mcp-step-05", version: "1.0.0" });
	// Tools (the model decides), resources (the app or user attaches) and one prompt (the user picks).
	registerNotesTools(server, notes);
	registerNoteResources(server, notes);
	registerMemberTools(server, env.AUTH_DB, caller);
	registerNotePrompts(server);
	return server;
});

export default {
	// The explicit return type matters: without it, the types of env and this file depend on each other.
	async fetch(request: Request): Promise<Response> {
		const { pathname } = new URL(request.url);
		const isAuthPath = pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/");
		const isPage = PAGE_PATHS.has(pathname);
		const isMcp = pathname === "/mcp";
		// The MCP handler answers unknown paths (404) and a browser's OPTIONS check, which never carries a token.
		if (!(isAuthPath || isPage || isMcp) || (isMcp && request.method === "OPTIONS")) return handler.fetch(request);

		const auth = createAuth({
			database: env.AUTH_DB,
			secret: env.BETTER_AUTH_SECRET,
			baseURL: env.BETTER_AUTH_URL,
		});
		if (isAuthPath) return auth.handler(request);
		if (isPage) return handlePage(request, auth);

		// Checks the token's signature, issuer, expiry and audience (issued for this /mcp and no other).
		// Without a valid token it answers 401 and says where to sign in, which starts the client's OAuth flow.
		const protectedMcp = requireMcpAuth(
			auth,
			async (verifiedRequest, claims) => {
				const caller = await resolveCaller(env.AUTH_DB, claims);
				if (!caller) return notInCompany();
				return handler.fetch(verifiedRequest, { authInfo: toAuthInfo(verifiedRequest, claims, caller) });
			},
			{ resource: `${env.BETTER_AUTH_URL}/mcp` },
		);
		return protectedMcp(request);
	},
} satisfies ExportedHandler;

/** 403, not 401: we know who this is, and signing in to the same company again wouldn't help. */
const notInCompany = () =>
	Response.json(
		{
			jsonrpc: "2.0",
			error: { code: -32003, message: "You no longer belong to the company this connection was made for. Reconnect and choose another company." },
			id: null,
		},
		{ status: 403 },
	);
