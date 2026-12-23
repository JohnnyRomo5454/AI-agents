/** A conversation from the first question to a person, with every event. No keys, no network, same output every time. */
import type { AgentEvent, ModelMessage, TraceStep } from "@ai-agents/contracts";
import { ManualClock, createLogger, sequentialIds } from "@ai-agents/core";
import { MockModel } from "@ai-agents/models";
import { AgentEngine, MemoryApprovals, MemoryLedger, ToolRegistry, memoryBudget } from "../src/index.ts";
import { blueprint, calendar, rules, tools } from "./bright-home.ts";

const print = (line = ""): void => console.log(line);
const clock = new ManualClock("2026-01-05T10:00:00Z");
const ids = sequentialIds();
const trace: TraceStep[] = [];

const engine = new AgentEngine({
  model: MockModel.rules(rules),
  tools: new ToolRegistry(tools),
  // Invented prices, in USD per million tokens.
  prices: { "mock-1": { input: 3, cachedInput: 0.3, output: 15 } },
  expectedModel: "mock-1",
  clock,
  logger: createLogger({ level: "error" }),
  approvals: new MemoryApprovals(),
  ledger: new MemoryLedger(),
  reserveBudget: memoryBudget(1, clock),
  trace: { record: async (step) => void trace.push(step) },
});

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

async function talk(messages: readonly string[]): Promise<void> {
  const conversationId = ids("conv");
  const history: ModelMessage[] = [];
  for (const message of messages) {
    print(`Customer  ${message}`);
    const run = engine.run({ runId: ids("run"), conversationId, blueprint, language: "en", history, message });
    let text = "";
    for await (const event of run) {
      if (event.type === "text") text += event.delta;
      const line = describeEvent(event);
      if (line !== undefined) print(`    · ${line}`);
    }
    print(`Agent     ${text}\n`);
    history.push(...run.messages);
    clock.advance(60_000);
  }
}

print("Bright Home is an invented company, and the model is a mock: rules, not intelligence.");
print("What you see working is the engine: tools, approvals, limits and handoff.\n");
print(`Agent     ${blueprint.greeting.en}\n`);

await talk([
  "Hi, what times are free on Tuesday?",
  "Please book it at 3",
  "Yes, but at 5",
  "Yes please",
  "Can I talk to a person about the parking?",
]);

print("--- In Spanish: the customer changes their mind\n");
await talk(["Hola, quiero reservar a las 9", "No, gracias"]);

print(`Calendar: ${calendar.map(({ code, time }) => `${code} at ${time}`).join(", ")}. One visit, and only after a clear yes.`);
print(`Trace: ${trace.length} steps, $${trace.reduce((total, { costUsd = 0 }) => total + costUsd, 0).toFixed(5)} (invented prices).`);
