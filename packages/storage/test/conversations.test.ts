import type { ModelMessage, PendingApproval } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { person, talkTo, useStorage } from "./helpers.ts";

const t = useStorage();

const approval = (id: string, expiresAt = "2027-01-01T00:00:00.000Z"): PendingApproval => ({
  id,
  tool: "book_visit",
  by: "customer",
  description: "Book at 15:00",
  input: { time: "15:00" },
  expiresAt,
});

describe("conversations", () => {
  it("come back exactly as they were saved", async () => {
    const tenantId = await t.newTenant();
    const input = { ...person("u1"), handoffReason: "customer_asked" as const, pendingApproval: approval("a") };
    const created = await t.storage.forTenant(tenantId, (store) => store.conversations.create(input));
    const now = t.clock.now().toISOString();
    expect(created).toEqual({ ...input, id: created.id, createdAt: now, lastMessageAt: now });
    expect(await t.storage.forTenant(tenantId, (store) => store.conversations.get(created.id))).toEqual(created);
  });

  it("are one per person and channel while they are open, also with ten first messages at the same time", async () => {
    const tenantId = await t.newTenant();
    const tries = await Promise.allSettled(Array.from({ length: 10 }, () => talkTo(t.storage, tenantId, "u1")));
    expect(tries.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    for (const one of tries) if (one.status === "rejected") expect(one.reason).toMatchObject({ code: "conflict" });

    // The one who lost can go on in the same transaction.
    const [first] = tries.flatMap((one) => (one.status === "fulfilled" ? [one.value] : []));
    const found = await t.storage.forTenant(tenantId, async (store) => {
      await store.conversations.create(person("u1")).catch(() => undefined);
      return store.conversations.findOpen("whatsapp", "u1");
    });
    expect(found?.id).toBe(first?.id);
  });

  it("open again as another one after they are closed", async () => {
    const tenantId = await t.newTenant();
    const first = await talkTo(t.storage, tenantId, "u1");
    await t.storage.forTenant(tenantId, async (store) => {
      await store.conversations.changeStatus(first.id, "ai", "closed");
      expect(await store.conversations.findOpen("whatsapp", "u1")).toBeNull();
    });
    const second = await talkTo(t.storage, tenantId, "u1");
    expect(second.id).not.toBe(first.id);
    // Two open ones for the same person would split what they say.
    const reopen = t.storage.forTenant(tenantId, (store) => store.conversations.changeStatus(first.id, "closed", "ai"));
    await expect(reopen).rejects.toMatchObject({ code: "conflict" });
  });

  it("are taken by only one of two people", async () => {
    const tenantId = await t.newTenant();
    const { id } = await talkTo(t.storage, tenantId);
    await t.storage.forTenant(tenantId, (store) => store.conversations.changeStatus(id, "ai", "waiting_human"));
    const take = () => t.storage.forTenant(tenantId, (store) => store.conversations.changeStatus(id, "waiting_human", "human"));
    const results = await Promise.allSettled([take(), take()]);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((one) => one.status === "rejected")?.reason).toMatchObject({ code: "conflict" });
  });

  it("forget the approval when they are closed, and the reason when they go back to the agent", async () => {
    const tenantId = await t.newTenant();
    const { id } = await talkTo(t.storage, tenantId);
    await t.storage.forTenant(tenantId, async ({ conversations }) => {
      await conversations.setApproval(id, approval("a"));
      await conversations.changeStatus(id, "ai", "waiting_human");
      expect(await conversations.update(id, { handoffReason: "tool_failed" })).toMatchObject({ handoffReason: "tool_failed" });
      expect(await conversations.changeStatus(id, "waiting_human", "ai")).not.toHaveProperty("handoffReason");
      expect(await conversations.changeStatus(id, "ai", "closed")).not.toHaveProperty("pendingApproval");
    });
  });

  it("change language and details, and never the person", async () => {
    const tenantId = await t.newTenant();
    const { id } = await talkTo(t.storage, tenantId, "u1");
    await t.storage.forTenant(tenantId, async ({ conversations }) => {
      const customer = { channelUserId: "u1", email: "laura@example.test" };
      expect(await conversations.update(id, { language: "es", customer })).toMatchObject({ language: "es", customer });
      const other = conversations.update(id, { language: "en", customer: { channelUserId: "u2" } });
      await expect(other).rejects.toMatchObject({ code: "invalid_input" });
      expect(await conversations.get(id)).toMatchObject({ language: "es", customer });
    });
  });

  it("say that they do not exist", async () => {
    const tenantId = await t.newTenant();
    const attempts = [
      () => t.storage.forTenant(tenantId, (store) => store.conversations.changeStatus("none", "ai", "human")),
      () => t.storage.forTenant(tenantId, (store) => store.conversations.update("none", { language: "es" })),
      () => t.storage.forTenant(tenantId, (store) => store.conversations.setApproval("none", null)),
      () => t.storage.forTenant(tenantId, (store) => store.messages.add({ conversationId: "none", author: "customer", text: "Hi", citations: [] })),
      () => t.storage.forTenant(tenantId, (store) => store.history.append("none", "run_1", [])),
      () => t.storage.forTenant(tenantId, (store) => store.conversations.create({ ...person("u1"), agentId: "none" })),
    ];
    for (const attempt of attempts) await expect(attempt()).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("the approval of a conversation", () => {
  it("is taken once, and never when it expired or changed", async () => {
    const tenantId = await t.newTenant();
    const { id } = await talkTo(t.storage, tenantId);
    const take = (approvalId: string) => t.storage.forTenant(tenantId, (store) => store.conversations.takeApproval(id, approvalId));
    const set = (one: PendingApproval | null) => t.storage.forTenant(tenantId, (store) => store.conversations.setApproval(id, one));

    await set(approval("a"));
    await set(approval("b"));
    expect(await take("a")).toBeNull();
    const both = await Promise.all([take("b"), take("b")]);
    expect(both.filter((one) => one !== null)).toEqual([approval("b")]);

    await set(approval("c", t.clock.now().toISOString()));
    expect(await take("c")).toBeNull();
    await set(approval("d"));
    await set(null);
    expect(await take("d")).toBeNull();
  });
});

describe("pages", () => {
  it("give every conversation once, latest first, although others arrive in between", async () => {
    const tenantId = await t.newTenant();
    const ids: string[] = [];
    for (let index = 0; index < 7; index++) {
      ids.unshift((await talkTo(t.storage, tenantId, `u${index}`)).id);
      // Some at the same millisecond.
      if (index % 3 === 0) t.clock.advance(1000);
    }
    const list = (cursor?: string) =>
      t.storage.forTenant(tenantId, (store) => store.conversations.list({ status: "ai" }, { limit: 3, ...(cursor === undefined ? {} : { cursor }) }));
    const seen: string[] = [];
    let page = await list();
    t.clock.advance(1000);
    await talkTo(t.storage, tenantId, "late");
    for (;;) {
      seen.push(...page.items.map(({ id }) => id));
      if (page.nextCursor === undefined) break;
      page = await list(page.nextCursor);
    }
    expect([...seen].sort()).toEqual([...ids].sort());
    expect(new Set(seen).size).toBe(7);
  });

  it("filter by status, and have no next one at the exact end", async () => {
    const tenantId = await t.newTenant();
    const { id } = await talkTo(t.storage, tenantId, "u1");
    await talkTo(t.storage, tenantId, "u2");
    await t.storage.forTenant(tenantId, async ({ conversations }) => {
      await conversations.changeStatus(id, "ai", "human");
      expect((await conversations.list({ status: "human" }, {})).items.map((one) => one.id)).toEqual([id]);
      expect(await conversations.list({ status: "closed" }, {})).toEqual({ items: [] });
      const all = await conversations.list({}, { limit: 2 });
      expect([all.items.length, all.nextCursor]).toEqual([2, undefined]);
    });
  });

  it.each([{ limit: 0 }, { limit: 201 }, { limit: 1.5 }, { cursor: "nonsense" }, { cursor: Buffer.from('["x",1]').toString("base64url") }])(
    "reject %j",
    async (request) => {
      const tenantId = await t.newTenant();
      const list = t.storage.forTenant(tenantId, (store) => store.conversations.list({}, request));
      await expect(list).rejects.toMatchObject({ code: "invalid_input" });
    },
  );
});

describe("messages", () => {
  const say = (conversationId: string, text: string, externalId?: string) => ({
    conversationId,
    author: "customer" as const,
    text,
    citations: [],
    ...(externalId === undefined ? {} : { externalId }),
  });

  it("are saved once when the channel delivers them twice, also at the same time", async () => {
    const tenantId = await t.newTenant();
    const { id } = await talkTo(t.storage, tenantId);
    const add = (text: string) => t.storage.forTenant(tenantId, (store) => store.messages.add(say(id, text, "wamid.1")));
    const results = await Promise.all([add("Hi"), add("Hi"), add("Hi")]);
    expect(results.filter(({ created }) => created)).toHaveLength(1);
    expect(new Set(results.map(({ message }) => message.id)).size).toBe(1);

    t.clock.advance(60_000);
    expect(await add("Changed")).toMatchObject({ created: false, message: { text: "Hi" } });
    const conversation = await t.storage.forTenant(tenantId, (store) => store.conversations.get(id));
    expect(conversation?.lastMessageAt).toBe(results[0]?.message.createdAt);
  });

  it("with the same external id belong to different tenants and channels without touching each other", async () => {
    const [a, b] = [await t.newTenant(), await t.newTenant()];
    for (const tenantId of [a, b]) {
      const { id } = await talkTo(t.storage, tenantId);
      const web = await t.storage.forTenant(tenantId, (store) => store.conversations.create({ ...person("u1"), channel: "web" }));
      for (const conversationId of [id, web.id]) {
        const { created } = await t.storage.forTenant(tenantId, (store) => store.messages.add(say(conversationId, "Hi", "same-id")));
        expect(created).toBe(true);
      }
    }
  });

  it("keep their order, also in the same millisecond, and move the conversation up", async () => {
    const tenantId = await t.newTenant();
    const { id } = await talkTo(t.storage, tenantId);
    t.clock.advance(5000);
    await t.storage.forTenant(tenantId, async (store) => {
      // At the same time, on purpose: a transaction has one connection.
      await Promise.all(["1", "2", "3", "4"].map((text) => store.messages.add(say(id, text))));
      expect((await store.messages.recent(id, 3)).map(({ text }) => text)).toEqual(["2", "3", "4"]);
      expect((await store.conversations.get(id))?.lastMessageAt).toBe(t.clock.now().toISOString());
    });
  });

  it("accept what Postgres cannot store, and everything else comes back as it was", async () => {
    const tenantId = await t.newTenant();
    const { id } = await talkTo(t.storage, tenantId);
    const citations = [{ number: 1, documentId: "d", title: "Pri\0ces", locator: "p. 1", quote: "\ud83d" }];
    const input = { conversationId: id, author: "agent" as const, text: "a\0b \ud83d ñ 👍 ' \" \\ $1", citations, runId: "run_1" };
    const { message } = await t.storage.forTenant(tenantId, (store) => store.messages.add(input));
    expect(message).toMatchObject({ text: "ab \ufffd ñ 👍 ' \" \\ $1", runId: "run_1", citations: [{ title: "Prices", quote: "\ufffd" }] });
  });
});

describe("the history for the model", () => {
  const user = (text: string): ModelMessage => ({ role: "user", parts: [{ type: "text", text }] });
  const used: ModelMessage[] = [
    user("Free times?"),
    { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "find_slots", input: { day: "Tuesday", b: 1, a: [null] } }] },
    { role: "tool", results: [{ callId: "c1", ok: true, content: '["15:00"]' }] },
    { role: "assistant", text: "At 15:00", toolCalls: [] },
  ];

  it("keeps the calls and results of the tools, once per run", async () => {
    const tenantId = await t.newTenant();
    const { id } = await talkTo(t.storage, tenantId);
    await t.storage.forTenant(tenantId, async ({ history }) => {
      expect(await history.get(id, "run_1")).toBeNull();
      expect(await history.append(id, "run_1", used)).toEqual({ created: true });
      expect(await history.append(id, "run_1", [user("again")])).toEqual({ created: false });
      await history.append(id, "msg_7", [user("Thanks")]);
      expect(await history.get(id, "run_1")).toEqual(used);
      expect(await history.recent(id, 10)).toEqual([...used, user("Thanks")]);
      expect(await history.recent(id, 1)).toEqual([user("Thanks")]);
    });
  });
});
