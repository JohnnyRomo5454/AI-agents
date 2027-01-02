import type { ProcessedDocument, TenantId } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { blueprint, talkTo, useStorage } from "./helpers.ts";

const t = useStorage();
const save = (tenantId: TenantId, changes: object = {}) =>
  t.storage.forTenant(tenantId, (store) => store.agents.save({ ...blueprint, ...changes }));

describe("agents", () => {
  it("keep every version, and a conversation stays with its own", async () => {
    const tenantId = await t.newTenant();
    const { id } = await talkTo(t.storage, tenantId);
    expect(await save(tenantId, { tone: "Formal." })).toEqual({ ...blueprint, tone: "Formal.", version: 2, tenantId });
    await t.storage.forTenant(tenantId, async ({ agents, conversations }) => {
      const conversation = await conversations.get(id);
      expect(await agents.get("support", conversation?.agentVersion)).toEqual({ ...blueprint, version: 1, tenantId });
      expect(await agents.get("support")).toMatchObject({ version: 2, tone: "Formal." });
      expect(await agents.get("support", 3)).toBeNull();
      expect(await agents.get("other")).toBeNull();
    });
  });

  it("get different versions when several people save at the same time", async () => {
    const tenantId = await t.newTenant();
    const saved = await Promise.all(Array.from({ length: 5 }, () => save(tenantId)));
    expect(saved.map(({ version }) => version).sort()).toEqual([2, 3, 4, 5, 6]);
  });

  it("may use the collections that exist", async () => {
    const tenantId = await t.newTenant();
    await expect(save(tenantId, { collections: ["prices"] })).rejects.toMatchObject({ code: "invalid_input" });
    const prices = { collection: "prices", title: "Prices", type: "text" as const, contentHash: "h", content: new Uint8Array([1]) };
    await t.storage.forTenant(tenantId, ({ knowledge }) => knowledge.add(prices));
    expect(await save(tenantId, { collections: ["prices"] })).toMatchObject({ collections: ["prices"] });
  });

  it.each([
    [{ tools: ["find_slots", "delete_all"] }, 'tools: "delete_all" does not exist'],
    [{ tools: ["find_slots", "find_slots"] }, "repeated names"],
    [{ collections: ["contracts"] }, 'collections: "contracts" does not exist'],
    [{ limits: { ...blueprint.limits, maxSteps: 1000 } }, "limits.maxSteps"],
    [{ limits: { ...blueprint.limits, maxCostUsd: 0 } }, "limits.maxCostUsd"],
    [{ limits: { ...blueprint.limits, timeoutMs: Number.NaN } }, "limits.timeoutMs"],
    [{ languages: [] }, "languages"],
    [{ languages: ["fr"] }, "languages.0"],
    [{ greeting: { ...blueprint.greeting, es: "Hola, soy Laura." } }, "greeting.es: must say that it is an AI, or a virtual assistant"],
    [{ greeting: { ...blueprint.greeting, en: "Hi, I'm Laura, the assistant of the owner." } }, "greeting.en: must say that it is an AI, or a virtual assistant"],
    [{ handoff: { ...blueprint.handoff, message: { en: " ", es: "Ya voy" } } }, "handoff.message.en"],
    [{ id: "Has Spaces" }, "id"],
    [{ name: "" }, "name"],
  ])("are rejected with %j", async (changes, problem) => {
    const tenantId = await t.newTenant();
    await expect(save(tenantId, changes)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining(problem) as string });
    expect(await t.storage.forTenant(tenantId, (store) => store.agents.get("support"))).toMatchObject({ version: 1 });
  });

  it("only need the texts of the languages they speak", async () => {
    const tenantId = await t.newTenant();
    const texts = { greeting: { en: "I am an AI assistant", es: "" }, handoff: { ...blueprint.handoff, message: { en: "One moment", es: "" } } };
    expect(await save(tenantId, { languages: ["en"], ...texts })).toMatchObject({ version: 2 });
  });
});

describe("the settings of a tenant", () => {
  it("can be changed, and are checked", async () => {
    const tenantId = await t.newTenant();
    const settings = { name: "New name", dailyBudgetUsd: 2.5, retentionDays: 90 };
    await t.storage.saveTenant(tenantId, settings);
    expect(await t.storage.getTenant(tenantId)).toEqual({ ...settings, alertShare: 0.8 });
    // Saving without it keeps the one that there was.
    await t.storage.saveTenant(tenantId, { ...settings, alertShare: 0.5 });
    await t.storage.saveTenant(tenantId, settings);
    expect(await t.storage.getTenant(tenantId)).toEqual({ ...settings, alertShare: 0.5 });
    for (const wrong of [{ dailyBudgetUsd: -1 }, { dailyBudgetUsd: Number.NaN }, { retentionDays: 0 }, { name: " " }]) {
      await expect(t.storage.saveTenant(tenantId, { ...settings, ...wrong })).rejects.toMatchObject({ code: "invalid_input" });
    }
  });
});

describe("documents", () => {
  const document = (id: string, changes: Partial<ProcessedDocument> = {}): ProcessedDocument => ({
    id,
    fileName: "invoice.pdf",
    type: "invoice",
    status: "needs_review",
    fields: { total: { value: 120.5, evidence: { page: 1, quote: "Total $120.50" }, confidence: "review", issue: "blurry" } },
    failedRules: [{ id: "total", message: "does not add up" }],
    corrections: [{ field: "total", from: 120.5, to: null, by: "Ana", at: "2026-01-05T12:00:00.000Z" }],
    createdAt: "2026-01-05T12:00:00.000Z",
    ...changes,
  });

  it("are saved whole, changed and listed by status", async () => {
    const tenantId = await t.newTenant();
    const { id: conversationId } = await talkTo(t.storage, tenantId);
    await t.storage.forTenant(tenantId, async ({ documents }) => {
      await documents.save(document("d1", { conversationId }));
      await documents.save(document("d2", { createdAt: "2026-01-06T12:00:00.000Z" }));
      expect(await documents.get("d1")).toEqual(document("d1", { conversationId }));
      await documents.save(document("d1", { conversationId, status: "approved" }));
      expect((await documents.list({}, {})).items.map(({ id }) => id)).toEqual(["d2", "d1"]);
      expect((await documents.list({ status: "approved" }, {})).items.map(({ id }) => id)).toEqual(["d1"]);
      const first = await documents.list({}, { limit: 1 });
      const second = await documents.list({}, { limit: 1, cursor: first.nextCursor ?? "" });
      expect([first.items[0]?.id, second.items[0]?.id, second.nextCursor]).toEqual(["d2", "d1", undefined]);
    });
  });
});
