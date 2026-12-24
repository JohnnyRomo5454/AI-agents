/*
 * The business, for MCP clients such as Claude: its knowledge, its conversations and its documents. Read only.
 * Which business is asked about comes from the API key alone; no tool takes it as an argument.
 *
 * Protocol revision 2026-07-28, with the official SDK `@modelcontextprotocol/server`, which also answers clients
 * of 2025. https://modelcontextprotocol.io/specification/2026-07-28 [VERIFICAR: the page could not be opened;
 * the revision and the API come from the package itself]. Not tried against a real client.
 */
import { createMcpHandler, McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { AppError, type ProcessedDocument, type TenantId } from "@ai-agents/contracts";
import { toAppError, type Logger } from "@ai-agents/core";
import { z } from "zod";

export interface ConversationSummary {
  id: string;
  channel: string;
  status: string;
  language: string;
  customerName?: string;
  createdAt: string;
  lastMessageAt: string;
}

/** Where the answers come from. Every method sees only what belongs to the tenant that it receives. */
export interface McpSources {
  searchKnowledge(tenantId: TenantId, query: string): Promise<{ answerable: boolean; passages: { title: string; text: string }[] }>;
  listConversations(tenantId: TenantId, request: { limit: number; cursor?: string }): Promise<{ items: ConversationSummary[]; nextCursor?: string }>;
  getDocument(tenantId: TenantId, id: string): Promise<ProcessedDocument | null>;
}

export interface McpOptions {
  sources: McpSources;
  /** The business of the key, or null when the key is not good or may not read. */
  authenticate: (apiKey: string) => Promise<{ tenantId: TenantId } | null>;
  /** Sites whose pages may call this from a browser. Programs send no origin. */
  allowedOrigins?: readonly string[];
  logger: Logger;
  version?: string;
}

const MAX_PAGE = 50;

const reply = (value: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(value) }] });

export function mcpHandler({ sources, authenticate, allowedOrigins = [], logger, version = "1" }: McpOptions): (request: Request) => Promise<Response> {
  const serverFor = (tenantId: TenantId): McpServer => {
    const server = new McpServer({ name: "ai-agents", version });
    /** Errors of ours are said to the client; anything else is logged, and the client hears no technical reason. */
    const tool = async (name: string, work: () => Promise<unknown>): Promise<CallToolResult> => {
      try {
        return reply(await work());
      } catch (error) {
        const failure = toAppError(error);
        if (failure.code !== "not_found" && failure.code !== "invalid_input") logger.error("An MCP tool failed", { tenantId, tool: name, error: failure });
        const text = failure.code === "not_found" || failure.code === "invalid_input" ? failure.message : "It could not be read. Try again later";
        return { content: [{ type: "text", text }], isError: true };
      }
    };
    const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    server.registerTool(
      "search_knowledge",
      { description: "Searches the documents of the business. When it is not answerable, the documents do not say it.", inputSchema: z.object({ query: z.string().trim().min(1).max(500) }), annotations: readOnly },
      ({ query }) => tool("search_knowledge", () => sources.searchKnowledge(tenantId, query)),
    );
    server.registerTool(
      "list_conversations",
      {
        description: "The conversations of the business, a page at a time.",
        inputSchema: z.object({ limit: z.int().min(1).max(MAX_PAGE).default(20), cursor: z.string().max(500).optional() }),
        annotations: readOnly,
      },
      ({ limit, cursor }) => tool("list_conversations", () => sources.listConversations(tenantId, { limit, ...(cursor === undefined ? {} : { cursor }) })),
    );
    server.registerTool(
      "get_document",
      { description: "One document that the business sent to be read, with the values of its fields.", inputSchema: z.object({ id: z.string().min(1).max(100) }), annotations: readOnly },
      ({ id }) =>
        tool("get_document", async () => {
          const document = await sources.getDocument(tenantId, id);
          if (document === null) throw new AppError("not_found", "There is no such document");
          const { fileName, type, status, fields, createdAt } = document;
          return { id, fileName, type, status, createdAt, values: Object.fromEntries(Object.entries(fields).map(([name, { value }]) => [name, value])) };
        }),
    );
    return server;
  };

  const handler = createMcpHandler(({ authInfo }) => serverFor((authInfo?.extra?.tenantId ?? "") as TenantId), {
    onerror: (error) => logger.warn("An MCP request was not served", { error }),
  });

  return async (request) => {
    // The specification asks for it: a page of another site must not reach a server that the browser can see.
    const origin = request.headers.get("origin");
    if (origin !== null && !allowedOrigins.includes(origin)) return Response.json({ error: "This origin is not allowed" }, { status: 403 });
    const apiKey = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
    const who = apiKey === undefined ? null : await authenticate(apiKey);
    if (who === null) return Response.json({ error: "Send an API key with permission to read" }, { status: 401, headers: { "www-authenticate": "Bearer" } });
    return handler.fetch(request, { authInfo: { token: apiKey ?? "", clientId: who.tenantId, scopes: ["read"], extra: { tenantId: who.tenantId } } });
  };
}
