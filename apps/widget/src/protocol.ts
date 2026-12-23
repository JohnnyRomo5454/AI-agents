/** What the server says. It is checked here: a page can have an old widget and a new server. */
import type { ConversationStatus } from "@ai-agents/contracts";
import * as z from "zod/mini";

// Zod writes code to go faster, and a strict CSP forbids it.
z.config({ jitless: true });

const status = z.enum(["ai", "waiting_human", "human", "closed"]) satisfies z.ZodMiniType<ConversationStatus>;

const citation = z.object({
  number: z.number(),
  title: z.string(),
  locator: z._default(z.optional(z.string()), ""),
  quote: z._default(z.optional(z.string()), ""),
});
export type Citation = z.output<typeof citation>;

const message = z.object({
  id: z.string(),
  author: z.enum(["customer", "agent", "staff"]),
  text: z.string(),
  citations: z.array(citation),
  options: z.array(z.string()),
  runId: z.optional(z.string()),
  /** The id that this widget, or the one of another tab, gave to what the visitor wrote. */
  clientId: z.optional(z.string()),
});
export type Message = z.output<typeof message>;

export const sessionSchema = z.object({ token: z.string(), greeting: z.string() });
export const conversationSchema = z.object({ status: z.nullable(status), cursor: z.number(), messages: z.array(message) });
export const errorSchema = z.object({ error: z.object({ code: z.string() }) });

export const eventSchemas = {
  message,
  delta: z.object({ runId: z.string(), text: z.string() }),
  restart: z.object({ runId: z.string() }),
  status: z.object({ status }),
} as const;
