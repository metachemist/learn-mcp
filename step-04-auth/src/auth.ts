import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { jwt, organization } from "better-auth/plugins";
import type { DBAdapter } from "better-auth/types";
import { CLIENT_HOSTS, fetchClientMetadata } from "./client-metadata.ts";

// Better Auth is this server's OAuth authorization server: it signs people in, asks for consent and
// issues tokens. This file has no Cloudflare imports, so the schema generator (auth.cli.ts) can load
// the same settings in Node.

export type AuthSettings = {
	database: BetterAuthOptions["database"];
	/** Signs cookies and encrypts the private token-signing keys stored in the database. */
	secret: string;
	/** This Worker's public origin, for example https://learn-mcp-step-04.<you>.workers.dev */
	baseURL: string;
};

type Membership = { organizationId: string; userId: string; role: string };

/** Builds the auth instance. Call it inside each request: on Workers, one cached instance can hang later requests. */
export function createAuth({ database, secret, baseURL }: AuthSettings) {
	// The cast only drops this config's own generic type; it is the same adapter object.
	const adapter = async (): Promise<DBAdapter> =>
		(await auth.$context).adapter as unknown as DBAdapter;

	const membershipsOf = async (userId: string) =>
		(await adapter()).findMany<Membership>({ model: "member", where: [{ field: "userId", value: userId }] });

	/** The company, but only if the person belongs to it right now. */
	const verifiedCompany = async (userId: string, orgId: unknown) =>
		(await membershipsOf(userId)).find((m) => m.organizationId === orgId)?.organizationId;

	const auth = betterAuth({
		database,
		secret,
		baseURL,
		emailAndPassword: { enabled: true, minPasswordLength: 12 },

		// Counts attempts in D1, because each copy of the Worker has its own memory. The address comes from
		// Cloudflare's own header, which a caller can't forge. "enabled" must be set: by default Better Auth
		// only limits when NODE_ENV is "production", which Workers doesn't set, so it would silently be off.
		rateLimit: { enabled: true, storage: "database" },
		advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },

		// Better Auth's own /token route issues session tokens signed with the same key as access tokens.
		// It is off, so only the OAuth flow can produce a token.
		disabledPaths: ["/token"],

		databaseHooks: {
			session: {
				create: {
					// Runs at every sign-in. The first one creates the person's own company, with them as admin.
					before: async (session) => {
						let memberships = await membershipsOf(session.userId);
						if (memberships.length === 0) {
							await createPersonalCompany(await adapter(), session.userId);
							memberships = await membershipsOf(session.userId);
						}
						// With several companies, leave it empty: the person chooses on /select-company.
						const only = memberships.length === 1 ? memberships[0]?.organizationId : undefined;
						return { data: { ...session, activeOrganizationId: only } };
					},
				},
			},
		},

		plugins: [
			// Signs tokens with a private key and publishes the public half at /api/auth/jwks.
			jwt({ disableSettingJwtHeader: true }),

			// Companies (tenants), members and roles. Whoever creates a company is its admin.
			organization({ creatorRole: "admin" }),

			// The OAuth server itself, plus the discovery documents clients look for after a 401.
			// Dynamic Client Registration stays off (the default): Claude and ChatGPT both use CIMD.
			mcp({
				// Every token is issued for this address only, so it can't be replayed at another server.
				resource: `${baseURL}/mcp`,
				loginPage: "/sign-in",
				signup: { page: "/sign-up" },
				consentPage: "/consent",
				scopes: ["openid", "profile", "email", "offline_access"],
				// A refresh token works once. Reusing an old one is treated as theft.
				refreshTokenReuseInterval: 0,
				// This instance is rebuilt per request; remember that the resource row was already written.
				resourceSeedScope: "process",

				postLogin: {
					page: "/select-company",
					shouldRedirect: async ({ user, session, isContinuation }) => {
						if (!(await verifiedCompany(user.id, session.activeOrganizationId))) return true;
						return !isContinuation && (await membershipsOf(user.id)).length > 1;
					},
					// Ties the consent, the code and the refresh token to the company chosen.
					consentReferenceId: async ({ user, session }) => {
						const orgId = await verifiedCompany(user.id, session.activeOrganizationId);
						if (!orgId) throw new APIError("FORBIDDEN", { message: "Choose a company you belong to." });
						return orgId;
					},
				},

				// Writes the chosen company into the signed token. This also runs at every refresh, so someone
				// removed from the company can't renew their token. The role is deliberately left out: it can
				// change while a token is still valid, so the server looks it up on each call.
				customAccessTokenClaims: async ({ user, referenceId }) => {
					const orgId = user && (await verifiedCompany(user.id, referenceId));
					if (!orgId) {
						throw new APIError("BAD_REQUEST", {
							error: "invalid_grant",
							error_description: "You no longer belong to this company.",
						});
					}
					return { org_id: orgId };
				},
			}),

			// Lets an AI app identify itself with a URL to its own description (CIMD).
			cimd({
				fetchClientMetadataResource: fetchClientMetadata,
				metadataProfile: "mcp-2026-07-28",
				isMetadataDocumentUrlAllowed: (url) => CLIENT_HOSTS.has(new URL(url).host),
			}),
		],
	});
	return auth;
}

export type Auth = ReturnType<typeof createAuth>;

async function createPersonalCompany(adapter: DBAdapter, userId: string): Promise<void> {
	const user = await adapter.findOne<{ name: string }>({ model: "user", where: [{ field: "id", value: userId }] });
	const createdAt = new Date();
	const company = await adapter.create<Record<string, unknown>, { id: string }>({
		model: "organization",
		data: { name: `${user?.name || "My"} (personal)`, slug: `personal-${userId.toLowerCase()}`, createdAt },
	});
	await adapter.create({ model: "member", data: { organizationId: company.id, userId, role: "admin", createdAt } });
}
