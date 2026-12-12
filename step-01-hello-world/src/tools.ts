import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Tool names, descriptions and schemas are prompts: the model reads them to decide
// which tool to call, so each one says what it does and when to use it.

const greetInput = z.object({
	name: z
		.string()
		.trim()
		.min(1, "name must not be empty")
		.max(100, "name must be 100 characters or fewer")
		.describe("The name of the person to greet, for example 'Amina'."),
});

const greetOutput = z.object({ greeting: z.string() });

const getTimeInput = z.object({
	timezone: z
		.string()
		.trim()
		.min(1)
		.max(64)
		.optional()
		.describe(
			"An IANA time zone name such as 'Asia/Karachi' or 'America/New_York'. Defaults to 'UTC'.",
		),
});

const getTimeOutput = z.object({
	timezone: z.string(),
	iso: z.string().describe("The current moment as an ISO 8601 UTC timestamp."),
	local: z.string().describe("The current date and time written in the requested time zone."),
});

/** Returns the formatter's resolved zone name, or undefined when the name is not a real IANA zone. */
function formatInZone(timeZone: string, now: Date): string | undefined {
	try {
		return new Intl.DateTimeFormat("en-GB", {
			timeZone,
			dateStyle: "full",
			timeStyle: "long",
		}).format(now);
	} catch {
		// Intl throws a RangeError for unknown zones; the caller turns that into a recoverable error.
		return undefined;
	}
}

/** Registers Step 01's two tools on a server. Called once per request, on a fresh server. */
export function registerTools(server: McpServer): void {
	server.registerTool(
		"greet",
		{
			title: "Greet someone",
			description:
				"Return a friendly greeting for one person. Use this when the user asks to greet, welcome or say hello to someone by name. It does not tell the time.",
			inputSchema: greetInput,
			outputSchema: greetOutput,
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ name }) => {
			const output = { greeting: `Hello, ${name}! Welcome to Stockroom.` };
			return {
				content: [{ type: "text", text: output.greeting }],
				structuredContent: output,
			};
		},
	);

	server.registerTool(
		"get_time",
		{
			title: "Get the current time",
			description:
				"Return the current date and time, optionally in a given IANA time zone. Use this when the user asks what time or date it is, in any place. It does not greet anyone.",
			inputSchema: getTimeInput,
			outputSchema: getTimeOutput,
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				// The answer changes every second, so repeating the call is not idempotent.
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ timezone }) => {
			const zone = timezone ?? "UTC";
			const now = new Date();
			const local = formatInZone(zone, now);
			if (local === undefined) {
				// A recoverable error: tell the model how to fix its next call instead of throwing.
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `Unknown time zone "${zone}". Use an IANA name such as "Asia/Karachi" or "Europe/London", or leave the time zone out for UTC.`,
						},
					],
				};
			}
			const output = { timezone: zone, iso: now.toISOString(), local };
			return {
				content: [{ type: "text", text: `${local} (${zone})` }],
				structuredContent: output,
			};
		},
	);
}
