import type { AuthInfo } from "@modelcontextprotocol/server";

// Who is calling: the one place that turns a verified token into the identity tools can trust.
// The user and company come from the token, never from a tool argument, because the model writes those.

export type Role = "admin" | "member";
export type Caller = { userId: string; orgId: string; role: Role };

/**
 * Looks up the caller's role now, on every request, so removing or demoting someone takes effect on
 * their next call and not when their token expires. Returns null if they aren't in the company.
 */
export async function resolveCaller(db: D1Database, claims: Record<string, unknown>): Promise<Caller | null> {
	const { sub: userId, org_id: orgId } = claims;
	if (typeof userId !== "string" || typeof orgId !== "string") return null;
	const membership = await db
		.prepare(`select role from member where "userId" = ? and "organizationId" = ?`)
		.bind(userId, orgId)
		.first<{ role: string }>();
	if (!membership) return null;
	return { userId, orgId, role: toRole(membership.role) };
}

/** Better Auth can store several roles as "admin,member". Its built-in "owner" ranks above admin. */
export function toRole(stored: string): Role {
	const roles = stored.split(",").map((role) => role.trim());
	return roles.includes("admin") || roles.includes("owner") ? "admin" : "member";
}

/** Packs the caller into the SDK's AuthInfo, which travels with this one request only. */
export function toAuthInfo(request: Request, claims: Record<string, unknown>, caller: Caller): AuthInfo {
	return {
		token: request.headers.get("Authorization")?.split(" ")[1] ?? "",
		clientId: String(claims.azp),
		scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
		expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
		extra: { caller },
	};
}

/** Reads the caller back. It throws if there is none, so a server can never be built for an unknown caller. */
export function callerFrom(authInfo: AuthInfo | undefined): Caller {
	const caller = authInfo?.extra?.caller as Caller | undefined;
	if (!caller) throw new Error("No verified caller on this request.");
	return caller;
}
