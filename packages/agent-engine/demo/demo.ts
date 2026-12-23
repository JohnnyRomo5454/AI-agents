/** A conversation from the first question to a person, with every event, saved in Postgres. No keys, no network, same output every time. */
import type { AgentEvent } from "@ai-agents/contracts";
import { ManualClock, createLogger, sequentialIds } from "@ai-agents/core";
import { createGuards } from "@ai-agents/guards";
import { MockModel } from "@ai-agents/models";
import { PostgresStorage, migrate, openPglite } from "@ai-agents/storage";
import { AgentEngine, ToolRegistry } from "../src/index.ts";
import { blueprint, calendar, rules, tools } from "./bright-home.ts";

const print = (line = ""): void => console.log(line);
const clock = new ManualClock("2026-01-05T10:00:00Z");
const ids = sequentialIds();
const logger = createLogger({ level: "error" });
const { tenantId } = blueprint;

// PGlite is Postgres inside this process: nothing to install.
const db = await openPglite();
await migrate(db);

/** Everything that a new process builds when it starts. Nothing about the conversations is kept in memory. */
function start() {
  const storage = new PostgresStorage({ db, clock, ids, logger, catalog: { tools: tools.map(({ name }) => name) } });
  const engine = new AgentEngine({
    model: MockModel.rules(rules),
    guards: createGuards(),
    tools: new ToolRegistry(tools),
    // Invented prices, in USD per million tokens.
    prices: { "mock-1": { input: 3, cachedInput: 0.3, output: 15 } },
    expectedModel: "mock-1",
    clock,
    logger,
    approvals: storage.approvals,
    ledger: storage.ledger,
    reserveBudget: storage.reserveBudget,
    trace: storage.trace,
  });
  return { storage, engine };
}

let program = start();
await program.storage.saveTenant(tenantId, { name: "Bright Home", dailyBudgetUsd: 1, retentionDays: 90 });
await program.storage.forTenant(tenantId, (store) => store.agents.save(blueprint));

function describeEvent(event: AgentEvent): string | undefined {
  switch (event.type) {
    case "text":
      return undefined;
    case "tool_started":
      return `tool started    ${event.tool}`;
    case "tool_finished":
      return `tool finished   ${event.tool} (${event.ok ? "ok" : "failed"})`;
    case "approval_needed":
      return `needs approval  by the ${event.approval.by}: ${event.approval.description}`;
    case "handoff":
      return `handoff         ${event.reason}\n${event.summary.replace(/^/gm, "                      ")}`;
    case "finished":
      return `finished        ${event.result.stop}, ${event.result.steps} model calls, $${event.result.costUsd.toFixed(5)}`;
  }
}

/** Saves what the customer says, answers with what is saved, and saves the answer. */
async function answer(conversationId: string, text: string): Promise<void> {
  print(`Customer  ${text}`);
  const { storage, engine } = program;
  const { message, history, agent } = await storage.forTenant(tenantId, async (store) => {
    const conversation = await store.conversations.get(conversationId);
    return {
      message: (await store.messages.add({ conversationId, author: "customer", text, citations: [] })).message,
      history: await store.history.recent(conversationId, 50),
      agent: await store.agents.get(blueprint.id, conversation?.agentVersion),
    };
  });
  if (agent === null) throw new Error("The agent was not saved");

  // One id per message: processing it again does not act again.
  const run = engine.run({ runId: `run_${message.id}`, conversationId, blueprint: agent, language: "en", history, message: text });
  for await (const event of run) {
    const line = describeEvent(event);
    if (line !== undefined) print(`    · ${line}`);
    if (event.type !== "finished") continue;
    const { result } = event;
    await storage.forTenant(tenantId, async (store) => {
      await store.history.append(conversationId, result.runId, run.messages);
      await store.messages.add({ conversationId, author: "agent", text: result.text, citations: result.citations, runId: result.runId });
    });
    print(`Agent     ${result.text}\n`);
  }
  clock.advance(60_000);
}

const open = (channelUserId: string): Promise<string> =>
  program.storage.forTenant(tenantId, async ({ conversations }) => {
    const customer = { channelUserId };
    const { id } = await conversations.create({ channel: "web", agentId: blueprint.id, agentVersion: 1, customer, language: "en", status: "ai" });
    return id;
  });

print("Bright Home is an invented company, and the model is a mock: rules, not intelligence.");
print("What you see working is the engine: tools, approvals, limits and handoff, with everything saved in Postgres.\n");
print(`Agent     ${blueprint.greeting.en}\n`);

const laura = await open("visitor-1");
await answer(laura, "Hi, what times are free on Tuesday?");
await answer(laura, "Please book it at 3");
await answer(laura, "Yes, but at 5");

print("--- The program starts again: the question that was waiting for an answer is in the database\n");
program = start();
await answer(laura, "Yes please");
await answer(laura, "Can I talk to a person about the parking?");

print("--- In Spanish: the customer changes their mind\n");
const pedro = await open("visitor-2");
await answer(pedro, "Hola, quiero reservar a las 9");
await answer(pedro, "No, gracias");

print(`Calendar: ${calendar.map(({ code, time }) => `${code} at ${time}`).join(", ")}. One visit, and only after a clear yes.`);
const { rows } = await db.transaction((sql) =>
  sql.query<{ messages: number; steps: number; usd: number }>(
    `select (select count(*)::int from messages) as messages, count(*)::int as steps, sum(cost_usd)::float8 as usd from trace_steps`,
  ),
);
for (const { messages, steps, usd } of rows) print(`Saved: ${messages} messages and ${steps} trace steps, $${usd.toFixed(5)} (invented prices).`);
await db.close();
