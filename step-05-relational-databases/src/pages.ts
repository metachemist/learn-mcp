import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { Auth } from "./auth.ts";

// The pages a person sees while connecting Claude or ChatGPT: sign in (or sign up), choose a company if
// they have several, then allow or deny. They are plain HTML forms with no browser JavaScript.
//
// Better Auth sends the browser here with the OAuth request as a signed query string. Each form posts
// back to the same address, and we hand that query to Better Auth unchanged so it can carry on.

export const PAGE_PATHS: ReadonlySet<string> = new Set(["/sign-in", "/sign-up", "/select-company", "/consent"]);

export async function handlePage(request: Request, auth: Auth): Promise<Response> {
	const url = new URL(request.url);
	if (request.method !== "GET" && request.method !== "POST") {
		return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
	}
	const form = request.method === "POST" ? await request.formData() : undefined;
	switch (url.pathname) {
		case "/sign-in":
		case "/sign-up":
			return signInOrUp(request, auth, url, form);
		case "/select-company":
			return selectCompany(request, auth, url, form);
		default:
			return consent(request, auth, url, form);
	}
}

async function signInOrUp(request: Request, auth: Auth, url: URL, form?: FormData): Promise<Response> {
	const isSignUp = url.pathname === "/sign-up";
	let error = "";
	if (form) {
		const result = await callAuth(request, auth, isSignUp ? "/sign-up/email" : "/sign-in/email", {
			email: text(form, "email"),
			password: text(form, "password"),
			...(isSignUp ? { name: text(form, "name") } : {}),
			...oauthQuery(url),
		});
		if (result.ok) return result.next ?? page("Signed in", "<p>You are signed in. You can close this page.</p>", 200, result.cookies);
		error = result.message;
	}
	const other = isSignUp ? "/sign-in" : "/sign-up";
	return page(
		isSignUp ? "Create an account" : "Sign in",
		`${errorBox(error)}<form method="post">
${isSignUp ? `<label>Name <input name="name" autocomplete="name" required maxlength="100"></label>` : ""}
<label>Email <input name="email" type="email" autocomplete="email" required></label>
<label>Password <input name="password" type="password" autocomplete="${isSignUp ? "new-password" : "current-password"}" required${isSignUp ? ` minlength="12"` : ""}></label>
<button>${isSignUp ? "Create account" : "Sign in"}</button></form>
<p><a href="${escape(other + url.search)}">${isSignUp ? "I already have an account" : "Create an account"}</a></p>`,
		error ? 400 : 200,
	);
}

async function selectCompany(request: Request, auth: Auth, url: URL, form?: FormData): Promise<Response> {
	if (!(await auth.api.getSession({ headers: request.headers }))) return startAgain();
	let error = "";
	if (form) {
		// Better Auth refuses a company the person doesn't belong to, so an edited form gets nowhere.
		const chosen = await callAuth(request, auth, "/organization/set-active", { organizationId: text(form, "company") });
		const result = chosen.ok ? await callAuth(request, auth, "/oauth2/continue", { postLogin: true, ...oauthQuery(url) }) : chosen;
		if (result.ok && result.next) return result.next;
		error = result.ok ? "Something went wrong. Start again from your AI app." : result.message;
	}
	const companies = await auth.api.listOrganizations({ headers: request.headers });
	const choices = companies
		.map((c) => `<label class="choice"><input type="radio" name="company" value="${escape(c.id)}" required> ${escape(c.name)}</label>`)
		.join("\n");
	return page(
		"Choose a company",
		`${errorBox(error)}<p>This connection will only reach the company you choose.</p>
<form method="post">${choices}<button>Continue</button></form>`,
		error ? 400 : 200,
	);
}

async function consent(request: Request, auth: Auth, url: URL, form?: FormData): Promise<Response> {
	const session = await auth.api.getSession({ headers: request.headers });
	const query = await verifiedQuery(auth, url);
	if (!session || !query) return startAgain();

	let error = "";
	if (form) {
		const accept = text(form, "decision") === "allow";
		const result = await callAuth(request, auth, "/oauth2/consent", { accept, ...oauthQuery(url) });
		if (result.ok && result.next) return result.next;
		error = result.ok ? "Something went wrong. Start again from your AI app." : result.message;
	}

	const clientId = query.get("client_id") ?? "";
	const client = await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: request.headers });
	const companies = await auth.api.listOrganizations({ headers: request.headers });
	const company = companies.find((c) => c.id === session.session.activeOrganizationId);
	// An app chooses its own name, so show the addresses too: those it can't fake.
	return page(
		"Allow access?",
		`${errorBox(error)}<p>An app calling itself <strong>${escape(client.client_name ?? "unknown")}</strong> wants to use Stockroom Sales as you.</p>
<dl><dt>App address</dt><dd>${escape(hostOf(clientId))}</dd>
<dt>Sends you back to</dt><dd>${escape(hostOf(query.get("redirect_uri") ?? ""))}</dd>
<dt>Signed in as</dt><dd>${escape(session.user.email)}</dd>
<dt>Company</dt><dd>${escape(company?.name ?? "none")}</dd>
<dt>Permissions</dt><dd>${escape(query.get("scope") ?? "")}</dd></dl>
<form method="post"><button name="decision" value="allow">Allow</button>
<button name="decision" value="deny" class="secondary">Deny</button></form>`,
		error ? 400 : 200,
	);
}

type AuthResult = { ok: true; next?: Response; cookies: Headers } | { ok: false; message: string };

/** Calls Better Auth's own endpoint, so its origin checks and rate limits apply to our forms too. */
async function callAuth(request: Request, auth: Auth, path: string, body: Record<string, unknown>): Promise<AuthResult> {
	const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json" });
	for (const name of ["cookie", "origin", "cf-connecting-ip", "user-agent", "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest"]) {
		const value = request.headers.get(name);
		if (value) headers.set(name, value);
	}
	const target = new URL(`/api/auth${path}`, request.url);
	const response = await auth.handler(new Request(target, { method: "POST", headers, body: JSON.stringify(body) }));
	const data = (await response.json().catch(() => null)) as { message?: string; error_description?: string; url?: string } | null;
	if (!response.ok) return { ok: false, message: data?.message ?? data?.error_description ?? "That didn't work. Please try again." };

	const cookies = new Headers();
	for (const cookie of response.headers.getSetCookie()) cookies.append("Set-Cookie", cookie);
	if (!data?.url) return { ok: true, cookies };
	const next = new Headers(cookies);
	next.set("Location", data.url);
	next.set("Cache-Control", "no-store");
	return { ok: true, cookies, next: new Response(null, { status: 303, headers: next }) };
}

/** The signed OAuth request, or null if it was changed or has expired. */
async function verifiedQuery(auth: Auth, url: URL): Promise<URLSearchParams | null> {
	const { secret } = await auth.$context;
	return (await verifyOAuthQueryParams(url.search.slice(1), secret)) ? url.searchParams : null;
}

const oauthQuery = (url: URL) => (url.searchParams.has("sig") ? { oauth_query: url.search.slice(1) } : {});

const text = (form: FormData, name: string): string => {
	const value = form.get(name);
	return typeof value === "string" ? value : "";
};

const hostOf = (value: string): string => (URL.canParse(value) && new URL(value).host) || value;

const escape = (value: string): string =>
	value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const errorBox = (message: string): string => (message ? `<p class="error" role="alert">${escape(message)}</p>` : "");

const startAgain = () =>
	page("Start again", "<p>This sign-in link has expired or was changed. Go back to your AI app and connect again.</p>", 400);

function page(title: string, body: string, status = 200, cookies?: Headers): Response {
	const headers = new Headers(cookies);
	headers.set("Content-Type", "text/html; charset=utf-8");
	headers.set("Cache-Control", "no-store");
	headers.set("X-Content-Type-Options", "nosniff");
	// Not "no-referrer": that makes browsers send "Origin: null" with the form, which Better Auth refuses.
	headers.set("Referrer-Policy", "same-origin");
	// No scripts, and no other site may frame these pages. form-action must allow the trip back to the AI
	// app, because Chromium also applies it to the redirect that follows the form.
	headers.set(
		"Content-Security-Policy",
		"default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'",
	);
	return new Response(
		`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)} · Stockroom Sales</title><style>
:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:24rem;margin:10vh auto;padding:0 1rem}
label{display:block;margin:0 0 1rem}input:not([type=radio]){display:block;box-sizing:border-box;width:100%;padding:.6rem;font:inherit}
button{padding:.6rem 1.2rem;font:inherit;cursor:pointer}dt{font-weight:600}dd{margin:0 0 .6rem;overflow-wrap:anywhere}.error{color:#c62828}
</style></head><body><main><h1>${escape(title)}</h1>${body}</main></body></html>`,
		{ status, headers },
	);
}
