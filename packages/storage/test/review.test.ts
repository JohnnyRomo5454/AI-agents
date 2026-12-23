import { AppError, type ProcessedDocument, type TenantId } from "@ai-agents/contracts";
import { Alerts, MockAlertChannel } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { PostgresJobWorker } from "../src/index.ts";
import { logger, talkTo, useStorage } from "./helpers.ts";

/** What the review of this package tried and its own tests did not. */
const t = useStorage();
const DAY = 24 * 60 * 60_000;
const START = "2026-01-05T12:00:00.000Z";

const newWorker = () =>
  new PostgresJobWorker({ storage: t.storage, clock: t.clock, logger, alerts: new Alerts({ channels: [new MockAlertChannel()], clock: t.clock }), random: () => 1 });

const document = (id: string, changes: Partial<ProcessedDocument> = {}): ProcessedDocument => ({
  id,
  fileName: "a.pdf",
  type: "invoice",
  status: "received",
  fields: {},
  failedRules: [],
  corrections: [],
  createdAt: START,
  ...changes,
});

describe("pages", () => {
  it("skip nothing when the dates differ by less than a millisecond", async () => {
    const tenantId = await t.newTenant();
    const seen = await t.storage.forTenant(tenantId, async ({ documents }) => {
      for (const index of [0, 1, 2, 3]) await documents.save(document(`d${index}`, { createdAt: `2026-01-05T12:00:00.000${index}00Z` }));
      const ids: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await documents.list({}, { limit: 1, ...(cursor === undefined ? {} : { cursor }) });
        ids.push(...page.items.map(({ id }) => id));
        cursor = page.nextCursor;
      } while (cursor !== undefined);
      return ids;
    });
    expect(seen).toEqual(["d3", "d2", "d1", "d0"]);
  });

  it("with the cursor of another tenant show only their own rows", async () => {
    const [mine, theirs] = [await t.newTenant(), await t.newTenant()];
    for (const user of ["1", "2", "3"]) for (const tenantId of [mine, theirs]) await talkTo(t.storage, tenantId, user);
    const { nextCursor = "" } = await t.storage.forTenant(theirs, (store) => store.conversations.list({}, { limit: 1 }));
    const own = await t.storage.forTenant(mine, (store) => store.conversations.list({}, {}));
    const page = await t.storage.forTenant(mine, (store) => store.conversations.list({}, { cursor: nextCursor }));
    expect(own.items.map(({ id }) => id)).toEqual(expect.arrayContaining(page.items.map(({ id }) => id)));
  });
});

describe("a document of a person", () => {
  it("still belongs to them when it is saved again without its conversation", async () => {
    const tenantId = await t.newTenant();
    const { id: conversationId } = await talkTo(t.storage, tenantId, "laura");
    await t.storage.forTenant(tenantId, async ({ documents, privacy }) => {
      await documents.save(document("d", { conversationId }));
      await documents.save(document("d", { status: "approved" }));
      expect(await documents.get("d")).toEqual(document("d", { conversationId, status: "approved" }));
      expect(await privacy.eraseCustomer("whatsapp", "laura")).toMatchObject({ documents: 1 });
      expect(await documents.get("d")).toBeNull();
    });
  });
});

describe("the budget", () => {
  it("of a run that crosses midnight is settled on the day that paid for it", async () => {
    const tenantId = await t.newTenant({ dailyBudgetUsd: 1 });
    const yesterday = await t.storage.reserveBudget(tenantId, 0.9);
    t.clock.advance(DAY);
    expect(await t.storage.reserveBudget(tenantId, 0.9)).not.toBeNull();
    await yesterday?.settle(0);
    expect(await t.storage.reserveBudget(tenantId, 0.2)).toBeNull();
  });
});

describe("deleting a person", () => {
  it("while their own job runs does not stop the worker", async () => {
    const tenantId = await t.newTenant();
    const { id: conversationId } = await talkTo(t.storage, tenantId, "gone");
    await t.storage.forTenant(tenantId, async ({ jobs }) => {
      await jobs.enqueue({ type: "answer", payload: null, conversationId });
      await jobs.enqueue({ type: "report", payload: null });
    });
    const seen: string[] = [];
    const worker = newWorker();
    worker.on("answer", async () => {
      await t.storage.forTenant(tenantId, ({ privacy }) => privacy.eraseCustomer("whatsapp", "gone"));
      throw new AppError("unavailable", "The conversation is not there");
    });
    worker.on("report", async ({ type }) => void seen.push(type));
    await worker.runDue();
    expect(seen).toEqual(["report"]);
    expect(await t.admin("select 1 from jobs where tenant_id = $1 and type = 'answer'", [tenantId])).toEqual([]);
  });

  it("while messages and jobs arrive for them ends well, and leaves nothing", async () => {
    const tenantId = await t.newTenant();
    const { id: conversationId } = await talkTo(t.storage, tenantId, "busy");
    const codes = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        t.storage
          .forTenant(tenantId, async ({ jobs, messages, privacy }) => {
            if (index === 5) return void (await privacy.eraseCustomer("whatsapp", "busy"));
            await jobs.enqueue({ type: "answer", payload: null, conversationId });
            await messages.add({ conversationId, author: "customer", text: "Hi", citations: [] });
          })
          .catch((error: unknown) => (error as AppError).code),
      ),
    );
    expect(codes.filter((code) => code !== undefined && code !== "not_found")).toEqual([]);
    expect(await t.admin("select 1 from messages where tenant_id = $1", [tenantId])).toEqual([]);
  });
});

describe("a dead job", () => {
  it("that is tried again goes first in its line, and only its tenant can do it", async () => {
    const [mine, theirs] = [await t.newTenant(), await t.newTenant()];
    let isBroken = true;
    const seen: unknown[] = [];
    const worker = newWorker();
    worker.on("export", async ({ payload }) => {
      if (isBroken) throw new AppError("invalid_input", "broken");
      seen.push(payload);
    });
    const add = (payload: string) => t.storage.forTenant(mine, ({ jobs }) => jobs.enqueue({ type: "export", payload, concurrencyKey: "line" }));
    const { id } = await add("first");
    await worker.runDue();
    isBroken = false;
    await add("second");
    const retry = (tenantId: TenantId) => t.storage.forTenant(tenantId, ({ jobs }) => jobs.retry(id));
    await expect(retry(theirs)).rejects.toMatchObject({ code: "not_found" });
    await retry(mine);
    await worker.runDue();
    expect(seen).toEqual(["first", "second"]);
  });
});
