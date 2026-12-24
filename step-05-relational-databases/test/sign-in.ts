import type { D1Migration } from "@cloudflare/vitest-plugin";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { expect, inject, vi } from "vite-plus/test";

// Shared by the test files: it walks the real sign-in flow, the same pages and endpoints Claude uses,
// against a local D1 database. Only the AI app's own metadata document is faked.

declare module "vitest" {
	interface ProvidedContext {
		migrations: D1Migration[];
		/** The test database's owner, for checking tables the server can't read. */
		ownerUrl: string;
	}
}

export const ORIGIN = "https://example.com";
export const CLIENT_ID = "https://claude.ai/oauth/mcp-oauth-client-metadata";
export const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
export const VERIFIER = "a-test-code-verifier-that-is-at-least-43-characters-long";

export const clientDocument = {
	client_id: CLIENT_ID,
	client_name: "Claude",
	redirect_uris: [REDIRECT],
	grant_types: ["authorization_code", "refresh_token"],
	response_types: ["code"],
	token_endpoint_auth_method: "none",
};

/** Replaces outgoing requests, and records them so a test can prove none were made. */
export const mockFetch = (reply: () => Response) => vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply());

export const base64url = (bytes: ArrayBuffer) =>
	btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");

/** A tiny browser: it keeps cookies and never follows a redirect by itself. */
export class Browser {
	private cookies = new Map<string, string>();
	// Each browser has its own address, as real visitors do, so the rate limiter counts them apart.
	private address = `10.${crypto.getRandomValues(new Uint8Array(3)).join(".")}`;

	async go(url: string, form?: Record<string, string>): Promise<Response> {
		const response = await exports.default.fetch(new URL(url, ORIGIN).href, {
			method: form ? "POST" : "GET",
			redirect: "manual",
			headers: {
				cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
				"cf-connecting-ip": this.address,
				...(form ? { origin: ORIGIN } : {}),
			},
			body: form ? new URLSearchParams(form) : undefined,
		});
		for (const cookie of response.headers.getSetCookie()) {
			const [name = "", ...value] = (cookie.split(";")[0] ?? "").split("=");
			this.cookies.set(name, value.join("="));
		}
		return response;
	}
}

export const next = (response: Response): string => {
	expect([302, 303]).toContain(response.status);
	return response.headers.get("location") ?? "";
};

export async function authorizeUrl(changes: Record<string, string> = {}): Promise<string> {
	const challenge = base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER)));
	const query = new URLSearchParams({
		response_type: "code",
		client_id: CLIENT_ID,
		redirect_uri: REDIRECT,
		scope: "openid offline_access",
		state: "test-state",
		code_challenge: challenge,
		code_challenge_method: "S256",
		resource: `${ORIGIN}/mcp`,
		...changes,
	});
	return `/api/auth/oauth2/authorize?${query}`;
}

export const token = (body: Record<string, string>) =>
	exports.default.fetch(`${ORIGIN}/api/auth/oauth2/token`, {
		method: "POST",
		body: new URLSearchParams({ client_id: CLIENT_ID, resource: `${ORIGIN}/mcp`, ...body }),
	});

export type Tokens = { access_token: string; refresh_token: string; id_token: string };
export const claims = (jwt: string) => JSON.parse(atob((jwt.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;

export const password = "a long test password";
export const member = (email: string) =>
	env.AUTH_DB.prepare(
		`select member.id, member.role, member."organizationId" as orgId, member."userId" as userId from member join user on user.id = member."userId" where user.email = ?`,
	).bind(email);

/** Allows access on the consent page and swaps the code for tokens. */
export async function allowAndGetTokens(browser: Browser, consentUrl: string): Promise<Tokens> {
	const back = new URL(next(await browser.go(consentUrl, { decision: "allow" })));
	expect(back.origin + back.pathname).toBe(REDIRECT);
	expect(back.searchParams.get("state")).toBe("test-state");
	const code = back.searchParams.get("code") ?? "";
	const response = await token({ grant_type: "authorization_code", code, code_verifier: VERIFIER, redirect_uri: REDIRECT });
	expect(response.status).toBe(200);
	return response.json<Tokens>();
}

export const migrate = () => applyD1Migrations(env.AUTH_DB, inject("migrations"));

/** Signs up a new person (with their own personal company) and returns the tokens Claude would hold. */
export async function signUp(email: string, name = email): Promise<Tokens> {
	const fetched = mockFetch(() => Response.json(clientDocument));
	const browser = new Browser();
	const signIn = next(await browser.go(await authorizeUrl()));
	const consentUrl = next(await browser.go(signIn.replace("/sign-in", "/sign-up"), { name, email, password }));
	const tokens = await allowAndGetTokens(browser, consentUrl);
	fetched.mockRestore();
	return tokens;
}

/** Sends one JSON-RPC message to /mcp the way a client does: no handshake, no session. */
export const post = (method: string, params: Record<string, unknown>, accessToken?: string) =>
	exports.default.fetch(`${ORIGIN}/mcp`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: crypto.randomUUID(), method, params }),
	});
