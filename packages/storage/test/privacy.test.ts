import type { TenantId } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { START, person, talkTo, useStorage } from "./helpers.ts";

const t = useStorage();
const DAY = 24 * 60 * 60_000;

/** A conversation with something of every kind. */
async function converse(tenantId: TenantId, user: string) {
  const { id: conversationId } = await talkTo(t.storage, tenantId, user);
  const createdAt = t.clock.now().toISOString();
  await t.storage.ledger.begin(tenantId, { key: `k:${conversationId}`, conversationId, runId: "r", tool: "book_visit", input: { name: user } });
  await t.storage.trace.record({ tenantId, conversationId, runId: "r", index: 0, kind: "model", name: "m", startedAt: START, ms: 1, ok: true, detail: {} });
  await t.storage.forTenant(tenantId, async (store) => {
    await store.messages.add({ conversationId, author: "customer", text: `I am ${user}`, citations: [] });
    await store.messages.add({ conversationId, author: "agent", text: `Hi ${user}`, citations: [] });
    await store.history.append(conversationId, "r", [{ role: "user", parts: [{ type: "text", text: `I am ${user}` }] }]);
    await store.jobs.enqueue({ type: "answer", payload: { user }, conversationId });
    const document = { fileName: `${user}.pdf`, type: "id", status: "received" as const, fields: {}, failedRules: [], corrections: [], createdAt };
    await store.documents.save({ ...document, id: `doc:${conversationId}`, conversationId });
  });
  await t.storage.forServer(tenantId, async (_, server) => {
    await server.deliveries.add({ id: `send:${conversationId}`, conversationId, messageId: "m", part: 0, text: `Hi ${user}`, options: [] });
    await server.events.add(conversationId, "message", { text: `Hi ${user}` });
    await server.panel.noteUnanswered({ conversationId, question: `Is ${user} covered?`, topic: "cover" });
    await server.phone.startText({ id: `reminder:${conversationId}`, conversationId, contact: `hash of ${user}`, kind: "reminder" });
    await server.phone.agreeToTexts(`visit of ${user}`, conversationId);
  });
  return conversationId;
}

/** Whether the word is anywhere in the database. */
async function isStored(word: string): Promise<string[]> {
  const tables = await t.admin<{ name: string }>("select tablename as name from pg_tables where schemaname = 'public'");
  const found = await Promise.all(
    tables.map(async ({ name }) => ((await t.admin(`select 1 from ${name} x where x::text like $1 limit 1`, [`%${word}%`])).length > 0 ? [name] : [])),
  );
  return found.flat();
}

describe("deleting a person", () => {
  it("leaves nothing of them, says how much it was, and touches nobody else", async () => {
    const [mine, theirs] = [await t.newTenant(), await t.newTenant()];
    const first = await converse(mine, "person-to-erase");
    await t.storage.forTenant(mine, (store) => store.conversations.changeStatus(first, "ai", "closed"));
    await converse(mine, "person-to-erase");
    await converse(mine, "another-person");
    await converse(theirs, "neighbour-person");
    expect(await isStored("person-to-erase")).toHaveLength(11);

    const erase = (user: string) => t.storage.forTenant(mine, (store) => store.privacy.eraseCustomer("whatsapp", user));
    const counts = { conversations: 2, messages: 4, history: 2, actions: 2, trace_steps: 2, jobs: 2, documents: 2, document_files: 0, deliveries: 2, conversation_events: 2, call_requests: 0, calls: 0, unanswered_questions: 2, customer_texts: 2, visit_texts: 1 };
    expect(await erase("person-to-erase")).toEqual(counts);
    expect(await isStored("person-to-erase")).toEqual([]);
    expect((await isStored(first)).sort()).toEqual([]);
    expect(await isStored("another-person")).toHaveLength(11);
    expect(await erase("neighbour-person")).toMatchObject({ conversations: 0, messages: 0 });
    expect(await erase("person-to-erase")).toMatchObject({ conversations: 0, messages: 0 });
  });

  it("only in the channel that was asked", async () => {
    const tenantId = await t.newTenant();
    await converse(tenantId, "u1");
    const web = await t.storage.forTenant(tenantId, (store) => store.conversations.create({ ...person("u1"), channel: "web" }));
    await t.storage.forTenant(tenantId, async (store) => {
      await store.privacy.eraseCustomer("whatsapp", "u1");
      expect(await store.conversations.findOpen("whatsapp", "u1")).toBeNull();
      expect((await store.conversations.findOpen("web", "u1"))?.id).toBe(web.id);
    });
  });

  it("while an answer is being prepared: nothing comes back", async () => {
    const tenantId = await t.newTenant();
    const conversationId = await converse(tenantId, "in-a-hurry");
    await t.storage.forTenant(tenantId, (store) => store.privacy.eraseCustomer("whatsapp", "in-a-hurry"));
    const late = [
      () => t.storage.forTenant(tenantId, (store) => store.messages.add({ conversationId, author: "agent", text: "in-a-hurry", citations: [] })),
      () => t.storage.forTenant(tenantId, (store) => store.history.append(conversationId, "r2", [])),
      () => t.storage.trace.record({ tenantId, conversationId, runId: "r", index: 1, kind: "model", name: "in-a-hurry", startedAt: START, ms: 1, ok: true, detail: {} }),
      () => t.storage.ledger.begin(tenantId, { key: "k2", conversationId, runId: "r", tool: "in-a-hurry", input: {} }),
    ];
    for (const one of late) await expect(one()).rejects.toMatchObject({ code: "not_found" });
    expect(await isStored("in-a-hurry")).toEqual([]);
  });
});

describe("cleaning old data", () => {
  it("follows the days of each tenant, and never deletes what is recent", async () => {
    const keeps = await t.newTenant({ retentionDays: null });
    const cleans = await t.newTenant({ retentionDays: 30 });
    const old = { keeps: await converse(keeps, "u1"), cleans: await converse(cleans, "u1") };
    const alive = await converse(cleans, "u2");
    const loose = { id: "loose", fileName: "a.pdf", type: "x", status: "received" as const, fields: {}, failedRules: [], corrections: [], createdAt: t.clock.now().toISOString() };
    await t.storage.forTenant(cleans, (store) => store.documents.save(loose));
    await t.storage.forTenant(cleans, (store) => store.costs.add({ kind: "model", provider: "x", model: "x", costUsd: 1, at: START }));

    t.clock.advance(29 * DAY);
    await t.storage.forTenant(cleans, (store) => store.messages.add({ conversationId: alive, author: "customer", text: "Still here", citations: [] }));
    expect(await t.storage.cleanUp()).toEqual({ conversations: 0, documents: 0, jobs: 0 });
    t.clock.advance(DAY + 1);
    expect(await t.storage.cleanUp()).toEqual({ conversations: 1, documents: 1, jobs: 0 });
    expect(await t.storage.cleanUp()).toEqual({ conversations: 0, documents: 0, jobs: 0 });

    const exists = (tenantId: TenantId, id: string) => t.storage.forTenant(tenantId, async (store) => (await store.conversations.get(id)) !== null);
    expect(await Promise.all([exists(keeps, old.keeps), exists(cleans, old.cleans), exists(cleans, alive)])).toEqual([true, false, true]);
    expect(await t.storage.forTenant(cleans, (store) => store.costs.totalSince(START))).toBe(1);
  });

  it("deletes the jobs that ended long ago, and never the ones that wait", async () => {
    const tenantId = await t.newTenant();
    const ids = await t.storage.forTenant(tenantId, (store) => Promise.all(["done", "dead", "queued"].map(() => store.jobs.enqueue({ type: "x", payload: 1 }))));
    const now = t.clock.now().toISOString();
    await t.admin("update jobs set status = 'done', finished_at = $2::timestamptz where id = $1", [ids[0]?.id, now]);
    await t.admin("update jobs set status = 'dead', finished_at = $2::timestamptz where id = $1", [ids[1]?.id, now]);
    t.clock.advance(31 * DAY);
    expect(await t.storage.cleanUp()).toMatchObject({ jobs: 2 });
    expect(await t.admin("select id from jobs where tenant_id = $1", [tenantId])).toEqual([{ id: ids[2]?.id }]);
  });
});
