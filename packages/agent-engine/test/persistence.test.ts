import type { ModelMessage } from "@ai-agents/contracts";
import { ManualClock, createLogger, sequentialIds } from "@ai-agents/core";
import { PostgresStorage, migrate, openPglite, type Database } from "@ai-agents/storage";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { blueprint, call, play, setup, tenantId } from "./helpers.ts";

/** The engine with its memory in Postgres: what happens when a process dies and another one goes on. */
const clock = new ManualClock("2026-01-05T10:00:00Z");
const ids = sequentialIds();
let db: Database;
let storage: PostgresStorage;
let conversationId: string;

beforeAll(async () => {
  db = await openPglite();
  await migrate(db);
  storage = new PostgresStorage({ db, clock, ids, logger: createLogger({ level: "error" }), catalog: { tools: blueprint.tools } });
  await storage.saveTenant(tenantId, { name: "Bright Home", dailyBudgetUsd: 1, retentionDays: null });
  await storage.forTenant(tenantId, (store) => store.agents.save(blueprint));
}, 60_000);
afterAll(() => db.close());

beforeEach(async () => {
  const person = { channel: "web", agentId: "support", agentVersion: 1, language: "en", status: "ai" } as const;
  const { id } = await storage.forTenant(tenantId, (store) => store.conversations.create({ ...person, customer: { channelUserId: ids("visitor") } }));
  conversationId = id;
});

const { approvals, ledger, reserveBudget, trace } = {
  approvals: { get: (...args) => storage.approvals.get(...args), set: (...args) => storage.approvals.set(...args), take: (...args) => storage.approvals.take(...args) },
  ledger: { begin: (...args) => storage.ledger.begin(...args), finish: (...args) => storage.ledger.finish(...args), ofConversation: (...args) => storage.ledger.ofConversation(...args) },
  reserveBudget: (...args) => storage.reserveBudget(...args),
  trace: { record: (step) => storage.trace.record(step) },
} satisfies Pick<PostgresStorage, "approvals" | "ledger" | "reserveBudget" | "trace">;

/** A new process: it only shares the database with the previous one. */
const newProcess = (steps: Parameters<typeof setup>[0]) => setup(steps, { deps: { approvals, ledger, reserveBudget, trace, clock } });
const history = (): Promise<ModelMessage[]> => storage.forTenant(tenantId, (store) => store.history.recent(conversationId, 50));
const save = (runId: string, messages: readonly ModelMessage[]) => storage.forTenant(tenantId, (store) => store.history.append(conversationId, runId, messages));

describe("an approval that waits in the database", () => {
  it("is confirmed in another process, and the action happens once although the answer was never saved", async () => {
    const book = { calls: [call("book_visit", { time: "15:00", name: "Laura" })] };
    const first = newProcess([book]);
    const asked = await play(first.engine.run(first.input("Book at 3", { conversationId, runId: "a1" })));
    expect(asked.result.stop).toBe("waiting_approval");
    await save("a1", asked.messages);

    const second = newProcess([{ text: "Booked" }]);
    const yes = { conversationId, runId: "a2", history: await history() };
    await play(second.engine.run(second.input("Yes", yes)));
    expect(second.ran).toMatchObject([{ tool: "book_visit", input: { time: "15:00", name: "Laura" }, key: "approval:approval_a1" }]);

    // It died before saving the answer, so the same message is processed again.
    const third = newProcess([{ text: "Booked" }]);
    const again = await play(third.engine.run(third.input("Yes", { ...yes, history: await history() })));
    expect([third.ran.length, again.result.stop, again.result.text]).toEqual([0, "completed", "Booked"]);
  });

  it("acts once when two processes receive the same yes", async () => {
    const first = newProcess([{ calls: [call("book_visit", { time: "16:00" })] }]);
    const asked = await play(first.engine.run(first.input("Book at 4", { conversationId, runId: "b1" })));
    await save("b1", asked.messages);
    const both = [newProcess([{ text: "Booked" }]), newProcess([{ text: "Booked" }])];
    await Promise.all(both.map(async (one, index) => play(one.engine.run(one.input("Yes", { conversationId, runId: `b2_${index}`, history: await history() })))));
    expect(both.flatMap(({ ran }) => ran)).toHaveLength(1);
  });
});

describe("the history in the database", () => {
  it("reaches the model as it was, with the results of the tools", async () => {
    const first = newProcess([{ calls: [call("find_slots", { day: "Tuesday" }, "c1")] }, { text: "At 15:00" }]);
    const { messages } = await play(first.engine.run(first.input("Free times?", { conversationId, runId: "h1" })));
    await save("h1", messages);
    const second = newProcess([{ text: "You are welcome" }]);
    await play(second.engine.run(second.input("Thanks", { conversationId, runId: "h2", history: await history() })));
    expect(second.model.requests[0]?.messages.slice(0, -1)).toEqual(messages);
  });
});

describe("the daily budget in the database", () => {
  it("stops the run before calling the model", async () => {
    await storage.saveTenant(tenantId, { name: "Bright Home", dailyBudgetUsd: 0.001, retentionDays: null });
    const { engine, input, model } = newProcess([{ text: "Hi" }]);
    expect((await play(engine.run(input("Hi", { conversationId, runId: "d1" })))).result.stop).toBe("limit_reached");
    expect(model.requests).toHaveLength(0);
  });
});
