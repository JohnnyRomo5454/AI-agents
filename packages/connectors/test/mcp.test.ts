import { AppError, type ProcessedDocument, type TenantId } from "@ai-agents/contracts";
import { createLogger } from "@ai-agents/core";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { describe, expect, it, onTestFinished } from "vitest";
import { mcpHandler, type McpSources } from "../src/mcp/server.ts";

const [mine, theirs] = ["one", "two"] as [TenantId, TenantId];
const keys: Record<string, TenantId> = { "key-one": mine, "key-two": theirs };
const document = (id: string): ProcessedDocument => ({ id, fileName: `${id}.pdf`, type: "invoice", status: "approved", fields: { total: { value: 12, confidence: "high" } }, failedRules: [], corrections: [], createdAt: "2026-03-16T10:00:00.000Z" });

const sources: McpSources = {
  searchKnowledge: async (tenantId, query) => ({ answerable: true, passages: [{ title: `Prices of ${tenantId}`, text: query }] }),
  listConversations: async (tenantId, { limit }) => {
    if (limit === 13) throw new AppError("unavailable", "the database at 10.0.0.5 is down");
    return { items: [{ id: `conversation-of-${tenantId}`, channel: "web", status: "ai", language: "en", createdAt: "2026-03-16T10:00:00.000Z", lastMessageAt: "2026-03-16T10:00:00.000Z" }] };
  },
  getDocument: async (tenantId, id) => (id === `doc-of-${tenantId}` ? document(id) : null),
};
const handler = mcpHandler({ sources, authenticate: async (key) => (keys[key] === undefined ? null : { tenantId: keys[key] }), logger: createLogger({ level: "error", sink: () => undefined }) });
const URL_OF_SERVER = "https://panel.bright-home.test/mcp";

async function connect(key: string, mode: "auto" | "legacy" = "auto"): Promise<Client> {
  const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
  onTestFinished(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(URL_OF_SERVER), { requestInit: { headers: { authorization: `Bearer ${key}` } }, fetch: (url, init) => handler(new Request(url, init)) }));
  return client;
}
const textOf = (result: { content?: unknown }): string => (result.content as { text: string }[])[0]?.text ?? "";

describe("the MCP server", () => {
  it.each(["auto", "legacy"] as const)("offers its three read-only tools to the official client (%s)", async (mode) => {
    const client = await connect("key-one", mode);
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name).sort()).toEqual(["get_document", "list_conversations", "search_knowledge"]);
    expect(tools.every(({ annotations }) => annotations?.readOnlyHint === true)).toBe(true);
    expect(JSON.parse(textOf(await client.callTool({ name: "search_knowledge", arguments: { query: "oven" } })))).toEqual({ answerable: true, passages: [{ title: "Prices of one", text: "oven" }] });
    expect(JSON.parse(textOf(await client.callTool({ name: "get_document", arguments: { id: "doc-of-one" } })))).toMatchObject({ values: { total: 12 } });
  });

  it("speaks the revision 2026-07-28 with a client that does", async () => {
    expect((await connect("key-one")).getNegotiatedProtocolVersion()).toBe("2026-07-28");
  });

  it("does not give the document of another business, whatever the client sends", async () => {
    const client = await connect("key-one");
    const result = await client.callTool({ name: "get_document", arguments: { id: "doc-of-two", tenantId: "two" } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("There is no such document");
    expect(textOf(await client.callTool({ name: "list_conversations", arguments: {} }))).toContain("conversation-of-one");
  });

  it("does not say the technical reason of a failure", async () => {
    const result = await (await connect("key-one")).callTool({ name: "list_conversations", arguments: { limit: 13 } });
    expect(textOf(result)).toBe("It could not be read. Try again later");
  });

  it("lets nobody in without a good key, nor a page of another site", async () => {
    const post = (headers: Record<string, string>) => handler(new Request(URL_OF_SERVER, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }));
    expect((await post({})).status).toBe(401);
    expect((await post({ authorization: "Bearer key-three" })).status).toBe(401);
    expect((await post({ authorization: "Bearer key-one", origin: "https://evil.test" })).status).toBe(403);
    await expect(connect("key-three")).rejects.toThrow();
  });
});
