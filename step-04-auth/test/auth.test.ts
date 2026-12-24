import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { createAuth } from "../src/auth.ts";
import { resolveCaller } from "../src/caller.ts";
import { fetchClientMetadata } from "../src/client-metadata.ts";
import { allowAndGetTokens, authorizeUrl, Browser, claims, CLIENT_ID, clientDocument, member, migrate, mockFetch, next, ORIGIN, password, post, signUp, token } from "./sign-in.ts";

beforeAll(migrate);
afterEach(() => vi.restoreAllMocks());

describe("discovery", () => {
	it("describes the protected resource and where to sign in", async () => {
		const response = await exports.default.fetch(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [`${ORIGIN}/api/auth`] });
	});

	it("advertises client metadata documents and PKCE, and no dynamic registration", async () => {
		const response = await exports.default.fetch(`${ORIGIN}/.well-known/oauth-authorization-server/api/auth`);
		const metadata = await response.json<Record<string, unknown>>();
		expect(metadata).toMatchObject({ client_id_metadata_document_supported: true, code_challenge_methods_supported: ["S256"] });
		expect(metadata).not.toHaveProperty("registration_endpoint");
	});

	it("publishes only the public half of its signing keys", async () => {
		const { keys } = await (await exports.default.fetch(`${ORIGIN}/api/auth/jwks`)).json<{ keys: object[] }>();
		expect(keys.length).toBeGreaterThan(0);
		for (const key of keys) expect(key).not.toHaveProperty("d");
	});
});

describe("signing in", () => {
	it("gives a new user a personal company as admin, and a token for this server that names the company", async () => {
		mockFetch(() => Response.json(clientDocument));
		const browser = new Browser();
		const signIn = next(await browser.go(await authorizeUrl()));
		expect(signIn).toContain("/sign-in?");

		const consentUrl = next(await browser.go(signIn.replace("/sign-in", "/sign-up"), { name: "Ayesha <b>", email: "ayesha@example.com", password }));
		expect(consentUrl).toContain("/consent?");
		const html = await (await browser.go(consentUrl)).text();
		expect(html).toContain("claude.ai");
		expect(html).toContain("Ayesha &#60;b&#62; (personal)");

		const tokens = await allowAndGetTokens(browser, consentUrl);
		const row = await member("ayesha@example.com").first<{ role: string; orgId: string; userId: string }>();
		expect(row?.role).toBe("admin");
		const payload = claims(tokens.access_token);
		expect(payload).toMatchObject({ sub: row?.userId, org_id: row?.orgId, iss: `${ORIGIN}/api/auth` });
		expect([payload.aud].flat()).toContain(`${ORIGIN}/mcp`);
	});

	it("lets someone with two companies choose, and refuses a company they aren't in", async () => {
		mockFetch(() => Response.json(clientDocument));
		await new Browser().go("/sign-up", { name: "Owner", email: "owner@example.com", password });
		await new Browser().go("/sign-up", { name: "Bilal", email: "bilal@example.com", password });
		await new Browser().go("/sign-up", { name: "Stranger", email: "stranger@example.com", password });
		const owner = await member("owner@example.com").first<{ orgId: string }>();
		const bilal = await member("bilal@example.com").first<{ userId: string }>();
		const stranger = await member("stranger@example.com").first<{ orgId: string }>();
		await env.AUTH_DB.prepare(`insert into member (id, "organizationId", "userId", role, "createdAt") values ('m2', ?, ?, 'member', ?)`)
			.bind(owner?.orgId, bilal?.userId, new Date().toISOString())
			.run();

		const browser = new Browser();
		const signIn = next(await browser.go(await authorizeUrl()));
		const chooser = next(await browser.go(signIn, { email: "bilal@example.com", password }));
		expect(chooser).toContain("/select-company?");
		expect((await browser.go(chooser, { company: stranger?.orgId ?? "" })).status).toBe(400);

		const consentUrl = next(await browser.go(chooser, { company: owner?.orgId ?? "" }));
		const tokens = await allowAndGetTokens(browser, consentUrl);
		expect(claims(tokens.access_token).org_id).toBe(owner?.orgId);

		// Removed from the company: the next refresh fails, so access ends when this short-lived token does.
		await env.AUTH_DB.prepare("delete from member where id = 'm2'").run();
		const refreshed = await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token });
		expect(refreshed.status).toBe(400);
		expect(await refreshed.json()).toMatchObject({ error: "invalid_grant" });
	});

	it("refuses a wrong password, and a consent link that was changed", async () => {
		mockFetch(() => Response.json(clientDocument));
		const browser = new Browser();
		await new Browser().go("/sign-up", { name: "Dania", email: "dania@example.com", password });
		const signIn = next(await browser.go(await authorizeUrl()));
		expect((await browser.go(signIn, { email: "dania@example.com", password: "not the password" })).status).toBeGreaterThanOrEqual(400);
		const consentUrl = next(await browser.go(signIn, { email: "dania@example.com", password }));
		expect((await browser.go(consentUrl.replace("claude.ai", "evil.example"))).status).toBe(400);
	});
});

describe("client metadata documents", () => {
	it("refuses an app from an unknown host without fetching anything", async () => {
		const fetched = mockFetch(() => Response.json({}));
		const response = await new Browser().go(await authorizeUrl({ client_id: "https://evil.example/client.json" }));
		expect(response.headers.get("location") ?? "").not.toContain("/sign-in");
		await expect(fetchClientMetadata("https://evil.example/client.json")).rejects.toThrow("allowlist");
		await expect(fetchClientMetadata("http://claude.ai/client.json")).rejects.toThrow("allowlist");
		expect(fetched).not.toHaveBeenCalled();
	});

	it.each([301, 302, 303, 307, 308])("refuses a %i redirect", async (status) => {
		mockFetch(() => new Response(null, { status, headers: { Location: "https://claude.ai/other" } }));
		await expect(fetchClientMetadata(CLIENT_ID)).rejects.toThrow(`HTTP ${status}`);
	});

	it("lets 304 Not Modified through and passes If-None-Match on", async () => {
		const fetched = mockFetch(() => new Response(null, { status: 304 }));
		const response = await fetchClientMetadata(CLIENT_ID, { headers: { "If-None-Match": '"v1"' }, redirect: "error" });
		expect(response.status).toBe(304);
		expect(fetched.mock.calls[0]?.[1]).toMatchObject({ headers: { "If-None-Match": '"v1"' }, redirect: "manual" });
	});
});

describe("the protected /mcp endpoint", () => {
	/** Signs a token with the server's real key, so each test changes exactly one thing about a good token. */
	async function forge(changes: Record<string, unknown> = {}): Promise<string> {
		const row = await member("faisal@example.com").first<{ orgId: string; userId: string }>();
		const now = Math.floor(Date.now() / 1000);
		const auth = createAuth({ database: env.AUTH_DB, secret: env.BETTER_AUTH_SECRET, baseURL: env.BETTER_AUTH_URL });
		const good = { sub: row?.userId, org_id: row?.orgId, azp: CLIENT_ID, iss: `${ORIGIN}/api/auth`, aud: `${ORIGIN}/mcp`, iat: now, exp: now + 600 };
		return (await auth.api.signJWT({ body: { payload: { ...good, ...changes } } })).token;
	}
	let accessToken = "";
	beforeAll(async () => {
		accessToken = (await signUp("faisal@example.com")).access_token;
	});

	it("answers 401 without a token and says where to sign in", async () => {
		const response = await post("tools/list", {});
		expect(response.status).toBe(401);
		const challenge = response.headers.get("www-authenticate") ?? "";
		const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1] ?? "";
		expect((await exports.default.fetch(metadataUrl)).status).toBe(200);
	});

	it("accepts a token from the real sign-in flow, and the untouched forged one", async () => {
		expect((await post("tools/list", {}, accessToken)).status).toBe(200);
		expect((await post("tools/list", {}, await forge())).status).toBe(200);
	});

	it.each([
		["issued for another server", { aud: "https://other.example/mcp" }],
		["from another issuer", { iss: "https://other.example" }],
		["that has expired", { iat: 1_700_000_000, exp: 1_700_000_600 }],
	])("answers 401 to a token %s", async (_name, changes) => {
		expect((await post("tools/list", {}, await forge(changes))).status).toBe(401);
	});

	it("answers 401 to a token whose company was edited after signing", async () => {
		const [header, , signature] = accessToken.split(".");
		const edited = btoa(JSON.stringify({ ...claims(accessToken), org_id: "another-company" })).replace(/=/g, "");
		expect((await post("tools/list", {}, `${header}.${edited}.${signature}`)).status).toBe(401);
	});

	it("refuses a token for a company the user isn't in, or with no company", async () => {
		expect((await post("tools/list", {}, await forge({ org_id: "another-company" }))).status).toBe(403);
		expect((await post("tools/list", {}, await forge({ org_id: undefined }))).status).toBe(403);
	});

	it("reads the role from the database on each request, so a demotion or removal applies at once", async () => {
		const row = await member("faisal@example.com").first<{ id: string; orgId: string; userId: string }>();
		const caller = { userId: row?.userId, orgId: row?.orgId };
		expect(await resolveCaller(env.AUTH_DB, claims(accessToken))).toEqual({ ...caller, role: "admin" });
		await env.AUTH_DB.prepare("update member set role = 'member' where id = ?").bind(row?.id).run();
		expect(await resolveCaller(env.AUTH_DB, claims(accessToken))).toEqual({ ...caller, role: "member" });
		await env.AUTH_DB.prepare("delete from member where id = ?").bind(row?.id).run();
		expect((await post("tools/list", {}, accessToken)).status).toBe(403);
	});
});
