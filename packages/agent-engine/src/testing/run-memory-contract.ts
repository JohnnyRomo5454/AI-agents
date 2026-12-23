import assert from "node:assert/strict";
import type {
  ActionLedger,
  ActionStart,
  ApprovalStore,
  ConversationRef,
  PendingApproval,
  ReserveBudget,
} from "@ai-agents/contracts";
import type { ManualClock } from "@ai-agents/core";

export interface RunMemory {
  approvals: ApprovalStore;
  ledger: ActionLedger;
  /** With a limit of 1 USD per day for each tenant. */
  reserveBudget: ReserveBudget;
  /** The clock of the budget, at noon UTC. */
  clock: ManualClock;
  /** Conversations that exist and have nothing yet. `theirs` belongs to another tenant. */
  mine: ConversationRef;
  another: ConversationRef;
  theirs: ConversationRef;
}

export type CreateRunMemory = () => RunMemory | Promise<RunMemory>;

export interface RunMemoryCase {
  name: string;
  check: (create: CreateRunMemory) => Promise<void>;
}

const approval = (id: string): PendingApproval => ({
  id,
  tool: "book_visit",
  by: "customer",
  description: "Book Tuesday at 15:00",
  input: { time: "15:00", people: 2, notes: ["ring twice", null] },
  expiresAt: "2026-01-05T12:30:00.000Z",
});

const action = ({ conversationId }: ConversationRef, key: string): ActionStart => ({
  key,
  conversationId,
  runId: "run_1",
  tool: "book_visit",
  input: { time: "15:00" },
});

const reserved = async (reserveBudget: ReserveBudget, { tenantId }: ConversationRef, usd: number) => {
  const reservation = await reserveBudget(tenantId, usd);
  assert.ok(reservation, `${usd} USD must fit in the budget`);
  return reservation;
};

export const runMemoryContract: readonly RunMemoryCase[] = [
  {
    name: "gives back an approval exactly as it was, and only to its conversation",
    check: async (create) => {
      const { approvals, mine, another, theirs } = await create();
      assert.equal(await approvals.get(mine), null);
      await approvals.set(mine, approval("a"));
      assert.deepEqual(await approvals.get(mine), approval("a"));
      assert.equal(await approvals.get(another), null);
      assert.equal(await approvals.get(theirs), null);
      assert.equal(await approvals.take({ ...theirs, conversationId: mine.conversationId }, "a"), null);
      assert.deepEqual(await approvals.take(mine, "a"), approval("a"));
    },
  },
  {
    name: "replaces an approval, and the old one cannot be taken",
    check: async (create) => {
      const { approvals, mine } = await create();
      await approvals.set(mine, approval("a"));
      await approvals.set(mine, approval("b"));
      assert.equal(await approvals.take(mine, "a"), null);
      assert.equal((await approvals.get(mine))?.id, "b");
    },
  },
  {
    name: "gives an approval to only one of ten at the same time",
    check: async (create) => {
      const { approvals, mine } = await create();
      await approvals.set(mine, approval("a"));
      const taken = await Promise.all(Array.from({ length: 10 }, () => approvals.take(mine, "a")));
      assert.equal(taken.filter((one) => one !== null).length, 1);
      assert.equal(await approvals.get(mine), null);
    },
  },
  {
    name: "starts an action once, also when ten ask at the same time",
    check: async (create) => {
      const { ledger, mine } = await create();
      const started = await Promise.all(Array.from({ length: 10 }, () => ledger.begin(mine.tenantId, action(mine, "k"))));
      assert.equal(started.filter(({ created }) => created).length, 1);
      for (const { record } of started) assert.deepEqual(record, action(mine, "k"));
    },
  },
  {
    name: "remembers how an action ended, and keeps the first outcome",
    check: async (create) => {
      const { ledger, mine } = await create();
      await ledger.begin(mine.tenantId, action(mine, "k"));
      await ledger.finish(mine.tenantId, "k", { ok: true, content: "B-1" });
      await ledger.finish(mine.tenantId, "k", { ok: false, content: "late" });
      const { created, record } = await ledger.begin(mine.tenantId, action(mine, "k"));
      assert.equal(created, false);
      assert.deepEqual(record, { ...action(mine, "k"), outcome: { ok: true, content: "B-1" } });
    },
  },
  {
    name: "lists the actions of one conversation, oldest first",
    check: async (create) => {
      const { ledger, mine, another } = await create();
      for (const key of ["z", "a", "m"]) await ledger.begin(mine.tenantId, action(mine, key));
      await ledger.begin(another.tenantId, action(another, "other"));
      await ledger.finish(mine.tenantId, "a", { ok: true, content: "done" });
      const records = await ledger.ofConversation(mine);
      assert.deepEqual(
        records.map(({ key, outcome }) => [key, outcome?.content]),
        [["z", undefined], ["a", "done"], ["m", undefined]],
      );
    },
  },
  {
    name: "keeps the actions of two tenants apart, with the same key",
    check: async (create) => {
      const { ledger, mine, theirs } = await create();
      assert.equal((await ledger.begin(mine.tenantId, action(mine, "k"))).created, true);
      assert.equal((await ledger.begin(theirs.tenantId, action(theirs, "k"))).created, true);
      await ledger.finish(mine.tenantId, "k", { ok: true, content: "mine" });
      assert.equal((await ledger.ofConversation(theirs))[0]?.outcome, undefined);
      assert.deepEqual(await ledger.ofConversation({ ...theirs, conversationId: mine.conversationId }), []);
    },
  },
  {
    name: "never reserves more than the daily budget, with ten runs at the same time",
    check: async (create) => {
      const { reserveBudget, mine, theirs } = await create();
      const all = await Promise.all(Array.from({ length: 10 }, () => reserveBudget(mine.tenantId, 0.25)));
      assert.equal(all.filter((one) => one !== null).length, 4);
      await reserved(reserveBudget, theirs, 1);
    },
  },
  {
    name: "replaces the estimate with the real cost, once",
    check: async (create) => {
      const { reserveBudget, mine } = await create();
      const reservation = await reserved(reserveBudget, mine, 1);
      assert.equal(await reserveBudget(mine.tenantId, 0.25), null);
      await reservation.settle(0.5);
      await reservation.settle(0.5);
      await reserved(reserveBudget, mine, 0.5);
      assert.equal(await reserveBudget(mine.tenantId, 0.25), null);
    },
  },
  {
    name: "counts what was really spent, also above the estimate",
    check: async (create) => {
      const { reserveBudget, mine } = await create();
      await (await reserved(reserveBudget, mine, 0.5)).settle(1.5);
      assert.equal(await reserveBudget(mine.tenantId, 0.01), null);
    },
  },
  {
    name: "starts again every UTC day, and a late cost goes to the day it was reserved",
    check: async (create) => {
      const { reserveBudget, clock, mine } = await create();
      const yesterday = await reserved(reserveBudget, mine, 1);
      clock.advance(24 * 60 * 60_000);
      const today = await reserved(reserveBudget, mine, 0.75);
      await yesterday.settle(0);
      assert.equal(await reserveBudget(mine.tenantId, 0.5), null);
      await today.settle(0.5);
      await reserved(reserveBudget, mine, 0.5);
    },
  },
];
