import { exports } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { authorizeUrl, Browser, claims, clientDocument, migrate, mockFetch, next, ORIGIN, password, post, signUp, type Tokens } from "./sign-in.ts";

// Attacks from the security review. Each one must fail.

let tokens: Tokens;
beforeAll(async () => {
	await migrate();
	tokens = await signUp("review@example.com");
});
afterEach(() => vi.restoreAllMocks());

const encode = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");

describe("token validation", () => {
	it("refuses an unsigned token (alg: none)", async () => {
		const unsigned = `${encode({ alg: "none", typ: "JWT" })}.${encode(claims(tokens.access_token))}.`;
		expect((await post("tools/list", {}, unsigned)).status).toBe(401);
	});

	it("refuses an ID token, which says who signed in but grants no access", async () => {
		expect(tokens.id_token).toBeTruthy();
		expect((await post("tools/list", {}, tokens.id_token)).status).toBe(401);
	});
});

describe("redirect URIs and PKCE", () => {
	it.each([
		"https://evil.example/callback",
		"https://claude.ai.evil.example/api/mcp/auth_callback",
		"https://claude.ai/api/mcp/auth_callback/../other",
	])("never sends anyone to %s", async (redirect_uri) => {
		mockFetch(() => Response.json(clientDocument));
		const location = next(await new Browser().go(await authorizeUrl({ redirect_uri })));
		expect(new URL(location, ORIGIN).origin).toBe(ORIGIN);
		expect(location).toContain("error=");
	});

	it.each([
		["is missing", { code_challenge: "", code_challenge_method: "" }],
		["uses the weak plain method", { code_challenge_method: "plain" }],
	])("refuses a sign-in whose PKCE challenge %s", async (_name, changes) => {
		mockFetch(() => Response.json(clientDocument));
		const location = next(await new Browser().go(await authorizeUrl(changes)));
		expect(location).toContain("error=");
		expect(location).not.toContain("/sign-in");
	});
});

describe("other websites (CORS and forged forms)", () => {
	it("a web page elsewhere can't call /mcp, even with a valid token", async () => {
		const response = await exports.default.fetch(`${ORIGIN}/mcp`, {
			method: "POST",
			headers: {
				Origin: "https://evil.example",
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
				Authorization: `Bearer ${tokens.access_token}`,
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
		});
		expect(response.status).toBe(403);
	});

	it("gives other sites no permission to read sign-in answers", async () => {
		const response = await exports.default.fetch(`${ORIGIN}/api/auth/get-session`, { headers: { Origin: "https://evil.example" } });
		expect(response.headers.get("access-control-allow-origin")).toBeNull();
	});

	it("refuses a sign-in form posted from another site", async () => {
		const response = await exports.default.fetch(`${ORIGIN}/sign-in`, {
			method: "POST",
			headers: { Origin: "https://evil.example" },
			body: new URLSearchParams({ email: "review@example.com", password }),
		});
		expect(response.status).toBe(400);
		expect(response.headers.getSetCookie()).toEqual([]);
	});
});

describe("password guessing", () => {
	it("blocks an address after a few tries, even with the right password, and leaves others alone", async () => {
		const attacker = new Browser();
		for (let i = 0; i < 3; i++) await attacker.go("/sign-in", { email: "review@example.com", password: `wrong guess ${i}` });
		const blocked = await attacker.go("/sign-in", { email: "review@example.com", password });
		expect(blocked.status).toBe(400);
		expect(await blocked.text()).toContain("Too many requests");
		expect((await new Browser().go("/sign-in", { email: "review@example.com", password })).status).toBe(200);
	});
});
