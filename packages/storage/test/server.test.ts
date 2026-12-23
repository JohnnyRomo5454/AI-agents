import type { TenantId } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { talkTo, useStorage } from "./helpers.ts";

const t = useStorage();

async function fill(tenantId: TenantId) {
  const { id: conversationId } = await talkTo(t.storage, tenantId, "u1");
  const messageId = await t.storage.forServer(tenantId, async (_, server) => {
    const { id } = await server.inbox.add({ conversationId, author: "customer", text: "secret", externalId: "e1" }, "whatsapp");
    await server.deliveries.add({ id: "d1", conversationId, messageId: id, part: 0, text: "secret", options: [] });
    await server.events.add(conversationId, "message", { text: "secret" });
    await server.widgetKeys.save({ id: "w1", agentId: "support", allowedOrigins: ["https://a.test"] });
    await server.connections.save({ id: "c1", channel: "telegram", agentId: "support", config: {}, secrets: "secret" });
    await server.users.save({ id: "u1", email: "Owner@A.test", name: "Owner", role: "owner", passwordHash: "secret" });
    await server.sessions.create("hash", "u1", "csrf", "2027-01-01T00:00:00Z");
    await server.apiKeys.create({ id: "k1", name: "key", keyHash: "secret", scopes: [] });
    return id;
  });
  return { conversationId, messageId };
}

describe("what only the server uses", () => {
  it("is invisible to another tenant that knows every id", async () => {
    const [mine, theirs] = [await t.newTenant(), await t.newTenant()];
    const { conversationId, messageId } = await fill(theirs);

    await t.storage.forServer(mine, async (_, server) => {
      expect(await server.inbox.lock(conversationId)).toBeNull();
      expect(await server.inbox.message(messageId)).toBeNull();
      expect(await server.inbox.messages(conversationId, 10)).toEqual([]);
      expect(await server.inbox.conversationWith("whatsapp", "e1")).toBeNull();
      expect(await server.deliveries.of(conversationId, messageId)).toEqual([]);
      await server.deliveries.set("d1", "sent");
      expect(await server.events.after("u1", "support", 0, 10)).toEqual([]);
      await server.events.removeLive(conversationId, "r");
      expect(await server.widgetKeys.get("w1")).toBeNull();
      expect(await server.connections.get("c1")).toBeNull();
      expect(await server.users.byEmail("owner@a.test")).toBeNull();
      expect(await server.sessions.get("hash")).toBeNull();
      await server.sessions.delete("hash");
      expect(await server.apiKeys.get("k1")).toBeNull();
      expect(await server.apiKeys.list()).toEqual([]);
      expect(await server.apiKeys.revoke("k1")).toBe(false);
    });

    await t.storage.forServer(theirs, async (_, server) => {
      expect((await server.deliveries.of(conversationId, messageId))[0]?.status).toBe("pending");
      expect(await server.sessions.get("hash")).toMatchObject({ csrfToken: "csrf" });
      expect((await server.apiKeys.get("k1"))?.revokedAt).toBeUndefined();
      expect((await server.users.byEmail("OWNER@a.test"))?.role).toBe("owner");
    });
  });

  it("counts in windows, apart for each tenant and key", async () => {
    const [one, two] = [await t.newTenant(), await t.newTenant()];
    const hit = (tenantId: TenantId, key: string) => t.storage.forServer(tenantId, (_, server) => server.limits.hit(key, 60_000));
    expect([await hit(one, "a"), await hit(one, "a"), await hit(one, "b"), await hit(two, "a")]).toEqual([1, 2, 1, 1]);
    t.clock.advance(60_000);
    expect(await hit(one, "a")).toBe(1);
    expect(await t.admin("select 1 from rate_counters where tenant_id = $1 and key = 'a'", [one])).toHaveLength(1);
  });
});
