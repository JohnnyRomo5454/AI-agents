import assert from "node:assert/strict";
import { AppError, type ActionReport, type CallEnding, type CallReport, type CallStore, type TenantId } from "@ai-agents/contracts";

export interface CallStoreSetup {
  store: CallStore;
  /** Two businesses. Each one has the agent "receptionist". */
  mine: TenantId;
  theirs: TenantId;
}
export interface CallStoreCase {
  name: string;
  check: (create: () => CallStoreSetup | Promise<CallStoreSetup>) => Promise<void>;
}

const AT = "2026-07-20T15:00:00.000Z";
const LATER = "2026-07-20T15:01:00.000Z";
const started = (callId = "c1") => ({ callId, agentId: "receptionist", from: "+15125550142", to: "+15125550100", language: "en" as const, startedAt: AT });
const request = (toolCallId = "t1", turn = 2) => ({ toolCallId, tool: "find_times", input: { service: "Deep cleaning", when: "tomorrow" }, at: AT, turn });
const report = (text: string): ActionReport => ({ status: "done", tool: "find_times", input: { when: "tomorrow" }, data: { options: [1, null, "ñ"] }, text, messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] });
const result = (text = "ok") => ({ report: report(text), at: LATER });
const ending: CallEnding = {
  at: LATER,
  endedBy: "caller",
  transcript: [
    { speaker: "agent", text: "Hi, I am the AI assistant", atSeconds: 0 },
    { speaker: "caller", text: "Hello", atSeconds: 4.5 },
  ],
  durationSeconds: 60,
};
const summary = (text: string): CallReport => ({ result: "answered", reason: "hours", summary: text, done: [], nextSteps: [], warnings: [] });

export const callStoreContract: readonly CallStoreCase[] = [
  {
    name: "opens a call once, with one conversation",
    check: async (create) => {
      const { store, mine } = await create();
      const [first, second] = await Promise.all([store.open(mine, started()), store.open(mine, started())]);
      assert.equal(first.conversationId, second.conversationId);
      assert.deepEqual({ ...first, conversationId: "" }, { ...started(), conversationId: "", agentVersion: 1, requests: [] });
      assert.deepEqual(await store.get(mine, "c1"), first);
      assert.equal(await store.get(mine, "none"), null);
    },
  },
  {
    name: "completes a call whose first event came late, and changes nothing else",
    check: async (create) => {
      const { store, mine } = await create();
      await store.open(mine, { ...started(), from: "", to: "", startedAt: LATER });
      const known = await store.open(mine, started());
      assert.deepEqual([known.from, known.to, known.startedAt], ["+15125550142", "+15125550100", AT]);
      const again = await store.open(mine, { ...started(), from: "+15125550199", startedAt: LATER });
      assert.deepEqual([again.from, again.startedAt], ["+15125550142", AT]);
    },
  },
  {
    name: "has two calls of the same number at the same time",
    check: async (create) => {
      const { store, mine } = await create();
      const [one, two] = [await store.open(mine, started("c1")), await store.open(mine, started("c2"))];
      assert.notEqual(one.conversationId, two.conversationId);
      await store.open(mine, { ...started("c3"), from: "" });
      await store.open(mine, { ...started("c4"), from: "" });
    },
  },
  {
    name: "takes each request once, in order, and the first result is the good one",
    check: async (create) => {
      const { store, mine } = await create();
      await store.open(mine, started());
      const both = await Promise.all([store.begin(mine, "c1", request()), store.begin(mine, "c1", request())]);
      assert.deepEqual(both.map(({ created }) => created).sort(), [false, true]);
      assert.equal((await store.begin(mine, "c1", request("t2", 4))).created, true);
      const finished = await store.finish(mine, "c1", "t1", result());
      assert.deepEqual(finished.requests, [{ ...request(), result: result() }, request("t2", 4)]);
      const again = await store.finish(mine, "c1", "t1", result("another"));
      assert.equal(again.requests[0]?.result?.report.text, "ok");
      const known = await store.begin(mine, "c1", request());
      assert.deepEqual([known.created, known.call.requests[0]?.result], [false, result()]);
    },
  },
  {
    name: "remembers what came late until it is told",
    check: async (create) => {
      const { store, mine } = await create();
      await store.open(mine, started());
      await store.begin(mine, "c1", request());
      await store.setLate(mine, "c1", "t1", true);
      assert.equal((await store.get(mine, "c1"))?.requests[0]?.isLate, true);
      await store.setLate(mine, "c1", "t1", false);
      assert.equal((await store.get(mine, "c1"))?.requests[0]?.isLate, undefined);
    },
  },
  {
    name: "ends once, and an action can still end after it",
    check: async (create) => {
      const { store, mine } = await create();
      await store.open(mine, started());
      await store.begin(mine, "c1", request());
      const ended = await store.end(mine, "c1", ending, "es");
      assert.deepEqual([ended.ended, ended.language], [ending, "es"]);
      const again = await store.end(mine, "c1", { ...ending, endedBy: "error", transcript: [] }, "en");
      assert.deepEqual([again.ended, again.language], [ending, "es"]);
      const late = await store.finish(mine, "c1", "t1", result());
      assert.deepEqual([late.ended, late.requests[0]?.result], [ending, result()]);
      assert.equal((await store.begin(mine, "c1", request("t2"))).created, true);
    },
  },
  {
    name: "keeps the last report, and one lead",
    check: async (create) => {
      const { store, mine } = await create();
      await store.open(mine, started());
      await store.saveReport(mine, "c1", summary("first"));
      await store.saveReport(mine, "c1", summary("second"));
      await store.setLead(mine, "c1", "lead_1");
      await store.setLead(mine, "c1", "lead_2");
      const call = await store.get(mine, "c1");
      assert.deepEqual([call?.report, call?.leadId], [summary("second"), "lead_1"]);
    },
  },
  {
    name: "keeps each business apart, also with the same id of call",
    check: async (create) => {
      const { store, mine, theirs } = await create();
      await store.open(mine, started());
      assert.equal(await store.get(theirs, "c1"), null);
      const attempts = [
        () => store.begin(theirs, "c1", request()),
        () => store.finish(theirs, "c1", "t1", result()),
        () => store.end(theirs, "c1", ending, "en"),
        () => store.saveReport(theirs, "c1", summary("x")),
        () => store.setLead(theirs, "c1", "l"),
      ];
      // One by one: a rejection that nobody waits for yet ends the process.
      for (const attempt of attempts) {
        await assert.rejects(attempt, (error) => error instanceof AppError && error.code === "not_found");
      }
      const other = await store.open(theirs, started());
      assert.notEqual(other, null);
      assert.deepEqual((await store.get(mine, "c1"))?.requests, []);
    },
  },
];
