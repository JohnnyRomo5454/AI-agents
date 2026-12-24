/* What a business connects to the server: accounts of other systems, and MCP clients with its API keys. */
import { googleProvider } from "@ai-agents/connectors";
import { fakeOAuth } from "@ai-agents/connectors/testing";
import type { TenantId } from "@ai-agents/contracts";
import { samples } from "@ai-agents/document-reader/testing";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { describe, expect, it, onTestFinished } from "vitest";
import { brightHome } from "../src/index.ts";
import { apiKeyFor } from "../src/http/auth.ts";
import { hashPassword, sha256 } from "../src/secrets.ts";
import { createWorld, type World } from "./world.ts";

const OTHER = "north-dental" as TenantId;

async function keyFor(world: World, tenantId: TenantId, scopes: string[]): Promise<{ id: string; key: string }> {
  const id = `key-${scopes.join("-")}`;
  await world.runtime.storage.forServer(tenantId, (_, server) => server.apiKeys.create({ id, name: "MCP", keyHash: sha256("secret"), scopes }));
  return { id, key: apiKeyFor(tenantId, id, "secret") };
}

async function mcp(world: World, key: string): Promise<(tool: string, args?: Record<string, unknown>) => Promise<{ isError: boolean; text: string }>> {
  const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode: "auto" } });
  onTestFinished(() => client.close());
  const transport = new StreamableHTTPClientTransport(new URL("https://panel.bright-home.test/mcp"), {
    requestInit: { headers: { authorization: `Bearer ${key}` } },
    fetch: (url, init) => world.request(new URL(url).pathname, init),
  });
  await client.connect(transport);
  return async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { isError: result.isError === true, text: (result.content as { text: string }[])[0]?.text ?? "" };
  };
}

describe("an MCP client", () => {
  it("sees the knowledge, the conversations and the documents of the business of its key, and no other", async () => {
    const world = await createWorld({}, brightHome);
    await world.runtime.storage.saveTenant(OTHER, { name: "North Dental", dailyBudgetUsd: 5, retentionDays: 90 });
    const visitor = await world.visitor();
    await visitor.say("m1", "How much is the oven cleaning?");
    await world.run();
    const staff = await world.staff();
    const files = (samples().find(({ name }) => name === "invoice-acme")?.files ?? []).map(({ name, content }) => ({ name, content: Buffer.from(content).toString("base64") }));
    const sent = await staff.post("/v1/documents", { files });
    const { document } = (await sent.json()) as { document: { id: string } };

    const mine = await mcp(world, (await keyFor(world, world.tenantId, ["read"])).key);
    const theirs = await mcp(world, (await keyFor(world, OTHER, ["read"])).key);

    expect((await mine("search_knowledge", { query: "oven cleaning price" })).text).toContain('"answerable":true');
    expect(JSON.parse((await theirs("search_knowledge", { query: "oven cleaning price" })).text)).toEqual({ answerable: false, passages: [] });
    expect(JSON.parse((await mine("list_conversations")).text)).toMatchObject({ items: [{ channel: "web", status: "ai" }] });
    expect(JSON.parse((await theirs("list_conversations")).text)).toEqual({ items: [] });
    expect(JSON.parse((await mine("get_document", { id: document.id })).text)).toMatchObject({ id: document.id, status: "received" });
    expect(await theirs("get_document", { id: document.id })).toEqual({ isError: true, text: "There is no such document" });
  });

  it("needs a key that may read and that still stands", async () => {
    const world = await createWorld();
    const writer = await keyFor(world, world.tenantId, ["write"]);
    const reader = await keyFor(world, world.tenantId, ["read"]);
    await expect(mcp(world, writer.key)).rejects.toThrow();
    await mcp(world, reader.key);
    await world.runtime.storage.forServer(world.tenantId, (_, server) => server.apiKeys.revoke(reader.id));
    await expect(mcp(world, reader.key)).rejects.toThrow();
  });
});

describe("the accounts of a business", () => {
  const connected = async () => {
    const oauth = fakeOAuth();
    const world = await createWorld({}, undefined, {
      connections: { providers: [googleProvider({ clientId: "client-id", clientSecret: "client-secret" })], redirectUri: "https://panel.bright-home.test/panel/connected", fetch: oauth.fetch },
    });
    const owner = await world.staff();
    const list = async () => ((await (await owner.get("/v1/panel/connections")).json()) as { connections: unknown[] }).connections;
    const connect = async () => {
      const { url } = (await (await owner.post("/v1/panel/connections/start", { provider: "google" })).json()) as { url: string };
      return new URL(url).searchParams.get("state") ?? "";
    };
    return { world, oauth, owner, list, connect };
  };

  it("are connected by the owner, and say on the panel when they stop working", async () => {
    const { world, oauth, owner, list, connect } = await connected();
    expect(await list()).toEqual([{ provider: "google", status: "disconnected" }]);
    const state = await connect();
    expect((await owner.post("/v1/panel/connections/finish", { state, code: "a-code" })).status).toBe(200);
    expect(await list()).toMatchObject([{ provider: "google", status: "active" }]);

    oauth.revoke();
    world.clock.advance(3_600_000);
    await expect(world.runtime.connections?.session("google").use(world.tenantId, async (token) => token)).rejects.toMatchObject({ code: "unauthorized" });
    expect(await list()).toMatchObject([{ provider: "google", status: "expired", problem: expect.any(String) as string }]);

    const gone = await world.request("/v1/panel/connections/google", { method: "DELETE", headers: owner.headers });
    expect(gone.status).toBe(204);
    expect(await list()).toEqual([{ provider: "google", status: "disconnected" }]);
  });

  it("cannot be connected by a viewer, an API key or the owner of another business", async () => {
    const { world, connect } = await connected();
    const state = await connect();
    const passwordHash = await hashPassword("viewer-password");
    await world.runtime.storage.forServer(world.tenantId, (_, server) => server.users.save({ id: "v", email: "viewer@bright-home.test", name: "Viewer", passwordHash, role: "viewer" }));
    const viewer = await world.staff({ ...world.demo, owner: { business: world.tenantId, email: "viewer@bright-home.test", password: "viewer-password" } });
    expect((await viewer.get("/v1/panel/connections")).status).toBe(200);
    expect((await viewer.post("/v1/panel/connections/start", { provider: "google" })).status).toBe(403);

    const { key } = await keyFor(world, world.tenantId, ["read", "write", "approve"]);
    const asKey = await world.request("/v1/panel/connections/start", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ provider: "google" }) });
    expect(asKey.status).toBe(403);

    await world.runtime.storage.saveTenant(OTHER, { name: "North Dental", dailyBudgetUsd: 5, retentionDays: 90 });
    await world.runtime.storage.forServer(OTHER, (_, server) => server.users.save({ id: "o", email: "owner@north-dental.test", name: "Olga", passwordHash, role: "owner" }));
    const other = await world.staff({ ...world.demo, owner: { business: OTHER, email: "owner@north-dental.test", password: "viewer-password" } });
    expect((await other.post("/v1/panel/connections/finish", { state, code: "a-code" })).status).toBeGreaterThanOrEqual(400);
    expect(((await (await other.get("/v1/panel/connections")).json()) as { connections: unknown[] }).connections).toEqual([{ provider: "google", status: "disconnected" }]);
  });
});
