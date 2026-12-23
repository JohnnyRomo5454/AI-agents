import type { Conversation, Message, TenantId } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import type { Outcome } from "../src/index.ts";
import { person, START, useStorage } from "./helpers.ts";

const t = useStorage();
const HOUR = 60 * 60_000;
const later = (ms: number): string => new Date(t.clock.now().getTime() + ms).toISOString();

async function talk(tenantId: TenantId, who: string, messages: [Message["author"], string][], extra: Partial<Conversation> = {}): Promise<string> {
  return t.storage.forTenant(tenantId, async (store) => {
    const { id } = await store.conversations.create({ ...person(who), ...(extra.customer === undefined ? {} : { customer: extra.customer }) });
    for (const [author, text] of messages) await store.messages.add({ conversationId: id, author, text, citations: [] });
    if (extra.status !== undefined) await store.conversations.changeStatus(id, "ai", extra.status);
    if (extra.handoffReason !== undefined) await store.conversations.update(id, { handoffReason: extra.handoffReason });
    return id;
  });
}

const note = (tenantId: TenantId, conversationId: string, question: string, topic: string) =>
  t.storage.forServer(tenantId, (_, server) => server.panel.noteUnanswered({ conversationId, question, topic }));

/** One of each kind, a day and a bit ago, so the quiet ones are quiet. */
async function aDay(tenantId: TenantId) {
  const answered: [Message["author"], string][] = [["customer", "Do you paint?"], ["agent", "Yes, we do [1]."]];
  const ids = {
    ai: await talk(tenantId, "555-0101", answered),
    team: await talk(tenantId, "555-0102", [["customer", "A person, please"], ["agent", "I am passing you to one."]], { status: "waiting_human", handoffReason: "customer_asked" }),
    written: await talk(tenantId, "555-0103", [["customer", "Hello"], ["staff", "Hi, this is Ana."]]),
    silent: await talk(tenantId, "555-0104", [["customer", "Anybody?"]]),
    unknown: await talk(tenantId, "555-0105", answered),
  };
  await note(tenantId, ids.unknown, "Do you clean gutters?", "clean gutter");
  t.clock.advance(25 * HOUR);
  const fresh = await talk(tenantId, "555-0106", answered);
  return { ...ids, fresh };
}

const listed = async (tenantId: TenantId, outcome?: Outcome) =>
  t.storage.forServer(tenantId, async (_, server) => (await server.panel.conversations(outcome === undefined ? {} : { outcome }, {})).items.map(({ id }) => id).sort());

describe("what the numbers of the home screen mean", () => {
  it("counts each conversation once, and each number is the list behind it", async () => {
    const tenantId = await t.newTenant();
    const since = later(-HOUR);
    const ids = await aDay(tenantId);
    const overview = await t.storage.forServer(tenantId, (_, server) => server.panel.overview(since));

    expect(overview).toMatchObject({ conversations: 6, resolvedByAi: 1, passedToPeople: 2, stillOpen: 3, unansweredQuestions: 1 });
    expect(await listed(tenantId, "ai")).toEqual([ids.ai]);
    expect(await listed(tenantId, "team")).toEqual([ids.team, ids.written].sort());
    expect(await listed(tenantId, "open")).toEqual([ids.silent, ids.unknown, ids.fresh].sort());
    expect(await listed(tenantId)).toHaveLength(overview.conversations);
  });

  it("counts a closed conversation as resolved without waiting a day", async () => {
    const tenantId = await t.newTenant();
    await talk(tenantId, "555-0101", [["customer", "Hi"], ["agent", "Hello"]], { status: "closed" });
    expect(await t.storage.forServer(tenantId, (_, server) => server.panel.overview(START))).toMatchObject({ resolvedByAi: 1, stillOpen: 0 });
  });

  it("has a row for every day, with the same totals", async () => {
    const tenantId = await t.newTenant();
    const since = t.clock.now().toISOString();
    await aDay(tenantId);
    await t.storage.forTenant(tenantId, (store) => store.costs.add({ kind: "model", provider: "mock", model: "m", costUsd: 0.25, at: t.clock.now().toISOString() }));
    t.clock.advance(48 * HOUR);
    const days = await t.storage.forServer(tenantId, (_, server) => server.panel.daily(since));
    expect(days.length).toBeGreaterThanOrEqual(3);
    expect(days.reduce((sum, day) => sum + day.resolvedByAi + day.passedToPeople + day.stillOpen, 0)).toBe(6);
    expect(days.reduce((sum, day) => sum + day.costUsd, 0)).toBeCloseTo(0.25);
    expect(days.at(-1)).toMatchObject({ resolvedByAi: 0, costUsd: 0 });
  });
});

describe("the list of conversations", () => {
  it("searches names and messages, and takes the signs of a pattern as plain text", async () => {
    const tenantId = await t.newTenant();
    const laura = await talk(tenantId, "555-0101", [["customer", "Is 100% of it covered?"]]);
    await talk(tenantId, "555-0102", [["customer", "100 dollars"]], { customer: { channelUserId: "555-0102", name: "Ramona" } });
    const find = async (search: string) =>
      t.storage.forServer(tenantId, async (_, server) => (await server.panel.conversations({ search }, {})).items);
    expect((await find("100%")).map(({ id }) => id)).toEqual([laura]);
    expect(await find("ramona")).toHaveLength(1);
    expect(await find("_")).toEqual([]);
  });

  it("shows the last message and who attends it", async () => {
    const tenantId = await t.newTenant();
    const id = await talk(tenantId, "555-0101", [["customer", "Hi"], ["staff", "Ana here"]], { status: "human" });
    await t.storage.forServer(tenantId, (_, server) => server.panel.setTakenBy(id, "Ana"));
    const [row] = (await t.storage.forServer(tenantId, (_, server) => server.panel.conversations({ status: "human" }, {}))).items;
    expect(row).toMatchObject({ id, preview: "Ana here", takenBy: "Ana", outcome: "team", unanswered: 0 });
  });
});

describe("questions without an answer", () => {
  it("puts together the ones about the same, and forgets them once answered", async () => {
    const tenantId = await t.newTenant();
    const [one, two] = [await talk(tenantId, "555-0101", []), await talk(tenantId, "555-0102", [])];
    await note(tenantId, one, "Do you clean gutters?", "clean gutter");
    await note(tenantId, one, "gutters cleaning?", "clean gutter");
    t.clock.advance(HOUR);
    await note(tenantId, two, "Can you clean the gutter?", "clean gutter");
    await note(tenantId, two, "Do you sell paint?", "paint sell");

    const open = await t.storage.forServer(tenantId, (_, server) => server.panel.unanswered());
    expect(open.map(({ topic, times }) => [topic, times])).toEqual([
      ["clean gutter", 2],
      ["paint sell", 1],
    ]);
    expect(open[0]).toMatchObject({ question: "Can you clean the gutter?", conversationIds: [two, one] });

    expect(await t.storage.forServer(tenantId, (_, server) => server.panel.resolveUnanswered("clean gutter"))).toBe(2);
    expect(await t.storage.forServer(tenantId, (_, server) => server.panel.unanswered())).toHaveLength(1);
  });
});

describe("costs", () => {
  it("says which agent and which channel spent, and what was not a conversation", async () => {
    const tenantId = await t.newTenant();
    const id = await talk(tenantId, "555-0101", [["customer", "Hi"]]);
    const at = t.clock.now().toISOString();
    await t.storage.forTenant(tenantId, async (store) => {
      await store.history.append(id, "run_a", []);
      await store.costs.add({ runId: "run_a", kind: "model", provider: "agent", model: "support", costUsd: 0.4, at });
      await store.costs.add({ kind: "model", provider: "mock", model: "m", costUsd: 0.2, at });
      await store.costs.add({ kind: "embedding", provider: "mock", model: "e", costUsd: 0.1, at });
    });
    const lines = await t.storage.forServer(tenantId, (_, server) => server.panel.costs(START));
    expect(lines.map(({ source, agentId, costUsd }) => [source, agentId ?? null, costUsd])).toEqual(
      expect.arrayContaining([
        ["whatsapp", "support", 0.4],
        ["documents", null, 0.2],
        ["knowledge", null, 0.1],
      ]),
    );
    expect(lines).toHaveLength(3);
  });
});

describe("another business", () => {
  it("sees none of it", async () => {
    const [mine, theirs] = [await t.newTenant(), await t.newTenant()];
    const since = later(-HOUR);
    const { unknown } = await aDay(theirs);
    await t.storage.forServer(mine, async (_, server) => {
      expect(await server.panel.overview(since)).toMatchObject({ conversations: 0, unansweredQuestions: 0, costUsd: 0 });
      expect((await server.panel.conversations({ search: "paint" }, {})).items).toEqual([]);
      expect(await server.panel.unanswered()).toEqual([]);
      expect(await server.panel.resolveUnanswered("clean gutter")).toBe(0);
      await server.panel.noteUnanswered({ conversationId: unknown, question: "x", topic: "x" });
      await server.panel.setTakenBy(unknown, "Eve");
      expect(await server.panel.steps(unknown)).toEqual([]);
    });
    await t.storage.forServer(theirs, async (_, server) => {
      expect(await server.panel.takenBy(unknown)).toBeNull();
      expect(await server.panel.unanswered()).toHaveLength(1);
    });
  });
});
