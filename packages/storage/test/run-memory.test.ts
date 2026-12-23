import { runMemoryContract, type RunMemory } from "@ai-agents/agent-engine/testing";
import { describe, expect, it } from "vitest";
import { START, talkTo, useStorage } from "./helpers.ts";

const t = useStorage();

const create = async (): Promise<RunMemory> => {
  const [a, b] = [await t.newTenant(), await t.newTenant()];
  const ref = async (tenantId: typeof a, user: string) => ({ tenantId, conversationId: (await talkTo(t.storage, tenantId, user)).id });
  const { approvals, ledger, reserveBudget } = t.storage;
  return { approvals, ledger, reserveBudget, clock: t.clock, mine: await ref(a, "u1"), another: await ref(a, "u2"), theirs: await ref(b, "u1") };
};

describe("what a run remembers, in Postgres", () => {
  it.each(runMemoryContract)("$name", ({ check }) => check(create));
});

describe("actions in doubt", () => {
  it("are listed until a person closes them, once, and the process that comes back late changes nothing", async () => {
    const { ledger, mine } = await create();
    const start = (key: string) => ledger.begin(mine.tenantId, { key, conversationId: mine.conversationId, runId: "run_1", tool: "book_visit", input: { time: "15:00" } });
    await start("k1");
    const startedAt = t.clock.now().toISOString();
    t.clock.advance(1000);
    await start("k2");
    const open = () => t.storage.forTenant(mine.tenantId, (store) => store.actions.listOpen({}));
    expect((await open()).items).toEqual([
      expect.objectContaining({ key: "k1", tool: "book_visit", input: { time: "15:00" }, startedAt }),
      expect.objectContaining({ key: "k2" }),
    ]);
    const close = (key: string) => t.storage.forTenant(mine.tenantId, (store) => store.actions.close(key, { ok: false, content: "It was not booked" }));
    await close("k1");
    await ledger.finish(mine.tenantId, "k1", { ok: true, content: "late" });
    expect((await open()).items.map(({ key }) => key)).toEqual(["k2"]);
    expect((await ledger.ofConversation(mine))[0]?.outcome).toEqual({ ok: false, content: "It was not booked" });
    await expect(close("k1")).rejects.toMatchObject({ code: "conflict" });
    await expect(close("none")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("the budget", () => {
  it("adds small amounts exactly, and rejects what is not a cost", async () => {
    const { reserveBudget, mine } = await create();
    // In binary, ten times 0.1 is less than 1, and adding more would fit.
    for (let index = 0; index < 10; index++) expect(await reserveBudget(mine.tenantId, 0.1)).not.toBeNull();
    expect(await reserveBudget(mine.tenantId, 0.0000001)).toBeNull();
    expect(await reserveBudget(mine.tenantId, 0)).not.toBeNull();
    for (const wrong of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(reserveBudget(mine.tenantId, wrong)).rejects.toMatchObject({ code: "invalid_input" });
    }
  });

  it("follows a change of the limit right away", async () => {
    const { reserveBudget, mine } = await create();
    expect(await reserveBudget(mine.tenantId, 1)).not.toBeNull();
    expect(await reserveBudget(mine.tenantId, 1)).toBeNull();
    await t.storage.saveTenant(mine.tenantId, { name: "Bright Home", dailyBudgetUsd: 2, retentionDays: null });
    expect(await reserveBudget(mine.tenantId, 1)).not.toBeNull();
  });
});

describe("traces and costs", () => {
  it("saves each step, also of a run that is processed again", async () => {
    const { mine } = await create();
    const step = {
      ...mine,
      runId: "run_1",
      index: 0,
      kind: "model" as const,
      name: "mock-1",
      startedAt: START,
      ms: 12.6,
      ok: true,
      usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 },
      costUsd: 0.000105,
      detail: { text: "\0[12 characters]" },
    };
    await t.storage.trace.record(step);
    await t.storage.trace.record(step);
    const rows = await t.admin("select name, ms, ok, usage, cost_usd::float8 as cost, detail from trace_steps where tenant_id = $1", [mine.tenantId]);
    const saved = { name: "mock-1", ms: 13, ok: true, usage: step.usage, cost: 0.000105, detail: { text: "[12 characters]" } };
    expect(rows).toEqual([saved, saved]);
  });

  it("adds up what was spent since a date", async () => {
    const tenantId = await t.newTenant();
    await t.storage.forTenant(tenantId, async ({ costs }) => {
      const entry = { kind: "model" as const, provider: "mock", model: "mock-1" };
      expect(await costs.totalSince(START)).toBe(0);
      await costs.add({ ...entry, costUsd: 5, at: "2026-01-04T23:59:59.999Z" });
      await costs.add({ ...entry, costUsd: 0.1, at: START, runId: "run_1" });
      await costs.add({ ...entry, costUsd: 0.2, at: "2026-01-06T00:00:00Z" });
      expect(await costs.totalSince(START)).toBe(0.3);
    });
    const negative = t.storage.forTenant(tenantId, ({ costs }) => costs.add({ kind: "voice", provider: "x", model: "x", costUsd: -1, at: START }));
    await expect(negative).rejects.toMatchObject({ code: "invalid_input" });
  });
});
