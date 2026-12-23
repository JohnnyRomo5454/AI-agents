/** The support agent of Bright Home in a terminal. No keys, no network, same output every time. The widget is in `npm run demo:support`. */
import { AgentEngine, MemoryApprovals, MemoryLedger, ToolRegistry } from "@ai-agents/agent-engine";
import type { AgentBlueprint, Language, ModelMessage } from "@ai-agents/contracts";
import { detectLanguage } from "@ai-agents/core";
import { createGuards } from "@ai-agents/guards";
import { createSearchTool } from "@ai-agents/knowledge";
import { BRIGHT_HOME, brightHomeBlueprint, brightHomeOrders, brightHomePrices, memoryAttempts, MemoryCrm, supportModel, TIME_ZONE } from "./bright-home/index.ts";
import { openBrightHome } from "./evals/bright-home.ts";
import { createSupportTools } from "./index.ts";

const print = (line = ""): void => console.log(line);
const { knowledge, clock, logger, close } = await openBrightHome();
const crm = new MemoryCrm();
const engine = new AgentEngine({
  model: supportModel(),
  guards: createGuards(),
  tools: new ToolRegistry([createSearchTool(knowledge), ...createSupportTools({ orders: brightHomeOrders(clock), crm, countAttempt: memoryAttempts(clock), timeZone: TIME_ZONE })]),
  prices: brightHomePrices,
  expectedModel: "mock-1",
  clock,
  logger,
  approvals: new MemoryApprovals(),
  ledger: new MemoryLedger(),
  reserveBudget: async () => ({ settle: async () => undefined }),
});
const blueprint: AgentBlueprint = { ...brightHomeBlueprint, tenantId: BRIGHT_HOME, version: 1 };

let talks = 0;
async function talk(title: string, messages: readonly string[]): Promise<void> {
  print(`\n--- ${title}`);
  const conversationId = `c${++talks}`;
  const history: ModelMessage[] = [];
  let language: Language = "en";
  for (const [index, message] of messages.entries()) {
    print(`Customer  ${message}`);
    language = detectLanguage(message) ?? language;
    const run = engine.run({ runId: `${conversationId}-${index}`, conversationId, blueprint, language, history, message });
    for await (const event of run) {
      if (event.type === "tool_finished") print(`    · ${event.tool} (${event.ok ? "ok" : "failed"})`);
      if (event.type === "approval_needed") print("    · waits for the yes of the customer");
      if (event.type === "handoff") print(`    · a person is called: ${event.reason}`);
      if (event.type !== "finished") continue;
      print(`Agent     ${event.result.text}`);
      for (const { number, title: source, locator } of event.result.citations) print(`          [${number}] ${[source, locator].filter(Boolean).join(", ")}`);
    }
    history.push(...run.messages);
  }
}

print("Bright Home is an invented company, and the model is a mock: rules, not intelligence.");
print("What you see working is the agent around it: its documents, its tools, its limits and its handoff.");
print(`\nAgent     ${brightHomeBlueprint.greeting.en}`);

await talk("An answer that depends on the size, with its source", ["How much is a deep cleaning?", "3 bedrooms"]);
await talk("The customer changes language in the middle", ["How late can I cancel for free?", "¿Cuánto tarda una devolución?"]);
await talk("Half of the answer is not in the documents", ["What are your hours, and do you clean pools?"]);
await talk("A visit: the code alone is not enough", ["When is my visit JOB-1042?", "512-555-0199", "laura@example.test"]);
await talk("A quote: nothing is sent before a yes", ["I want a quote for a deep cleaning on Friday", "I'm Laura Gómez, 512-555-0142", "yes"]);
await talk("A problem is not a chance to sell", ["The bathroom was not cleaned well", "This is the third time that you are late, I am furious"]);

print(`\nRequests in the CRM: ${crm.leads.length}. One, and only after a clear yes.`);
await close();
