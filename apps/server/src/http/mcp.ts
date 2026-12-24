/** The MCP server at /mcp, with the API keys of the panel: a key with "read" sees its business and nothing else. */
import { mcpHandler } from "@ai-agents/connectors/mcp";
import { AppError } from "@ai-agents/contracts";
import type { Hono } from "hono";
import type { Runtime } from "../runtime.ts";
import { fromApiKey } from "./auth.ts";
import type { AppEnv } from "./routes.ts";

export function serveMcp(app: Hono<AppEnv>, runtime: Runtime): void {
  const { storage, knowledge, logger } = runtime;
  const handle = mcpHandler({
    logger,
    authenticate: async (apiKey) => {
      // Only a bad key is "no": a database that is down must not be told as one.
      const principal = await fromApiKey(runtime, apiKey).catch((error: unknown) => {
        if (error instanceof AppError && error.code === "unauthorized") return null;
        throw error;
      });
      return principal?.permissions.has("read") === true ? { tenantId: principal.tenantId } : null;
    },
    sources: {
      searchKnowledge: async (tenantId, query) => {
        const collections = await storage.forTenant(tenantId, async (store) => {
          const found = new Set<string>();
          for (let cursor: string | undefined, first = true; first || cursor !== undefined; first = false) {
            const page = await store.knowledge.list({}, { limit: 200, ...(cursor === undefined ? {} : { cursor }) });
            for (const { collection } of page.items) found.add(collection);
            cursor = page.nextCursor;
          }
          return [...found];
        });
        const { answerable, hits } = await knowledge.search({ tenantId, query, collections });
        return { answerable, passages: hits.map(({ citation }) => ({ title: citation.title, text: citation.quote })) };
      },
      listConversations: async (tenantId, { limit, cursor }) => {
        const page = await storage.forTenant(tenantId, (store) => store.conversations.list({}, { limit, ...(cursor === undefined ? {} : { cursor }) }));
        // Names and states, not phones or emails: a client of MCP does not need them to find a conversation.
        const items = page.items.map(({ id, channel, status, language, customer, createdAt, lastMessageAt }) => ({
          id,
          channel,
          status,
          language,
          createdAt,
          lastMessageAt,
          ...(customer.name === undefined ? {} : { customerName: customer.name }),
        }));
        return { items, ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }) };
      },
      getDocument: async (tenantId, id) => (await storage.documents.get(tenantId, id))?.document ?? null,
    },
  });
  app.all("/mcp", (context) => handle(context.req.raw));
}
