// Fetches the document an AI app publishes about itself (a Client ID Metadata Document) and its keys.
//
// The address comes from whoever starts a sign-in, so fetching it blindly would let a stranger point
// this server at any address (SSRF). Better Auth's own fetcher checks the IP address it connects to,
// but it only runs in Node: a Worker can't see or pin that address. So we use a stricter rule instead,
// a short list of known hosts. To accept another AI app, add its host here in a reviewed change.

export const CLIENT_HOSTS: ReadonlySet<string> = new Set(["claude.ai", "chatgpt.com"]);

const TIMEOUT_MS = 5000;

export async function fetchClientMetadata(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const url = new URL(input instanceof Request ? input.url : input);
	if (url.protocol !== "https:" || !CLIENT_HOSTS.has(url.host)) {
		throw new Error(`Refused to fetch client metadata from ${url.origin}: the host is not on the allowlist.`);
	}

	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	const response = await fetch(url, {
		method: init?.method,
		headers: init?.headers,
		signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
		// Better Auth asks for redirect: "error", which Workers don't support, so refuse redirects below.
		redirect: "manual",
	});

	// A redirect could lead off the allowlist. 304 is not a redirect: it means "your copy is still current".
	if (response.status >= 300 && response.status < 400 && response.status !== 304) {
		throw new Error(`Refused a redirect (HTTP ${response.status}) while fetching client metadata.`);
	}
	return response;
}
