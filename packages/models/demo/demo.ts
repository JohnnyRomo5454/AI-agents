/** The mock model and the shared utilities, end to end. No keys, no network, same output every time. */
import { readFileSync } from "node:fs";
import type { ModelMessage, ModelProvider, ToolCall } from "@ai-agents/contracts";
import {
  ManualClock,
  NO_USAGE,
  addUsage,
  costUsd,
  createLogger,
  loadConfig,
  logConfigSchema,
  modelPricesSchema,
  priceOf,
  toAppError,
} from "@ai-agents/core";
import { MockEmbeddings, MockModel } from "../src/index.ts";
import { cosineSimilarity } from "../src/testing/index.ts";
import { rules, runTool, tools } from "./bright-home.ts";

const config = loadConfig(logConfigSchema);
const prices = modelPricesSchema.parse(JSON.parse(readFileSync(new URL("prices.json", import.meta.url), "utf8")));
const print = (line = ""): void => console.log(line);
const logger = createLogger({
  scope: "demo",
  level: config.LOG_LEVEL,
  clock: new ManualClock("2026-01-05T10:00:00Z"),
  sink: (line) => print(`  log   ${line}`),
});

/** The smallest loop that shows the pieces together. The real one, with limits and approvals, is a package of its own. */
async function ask(model: ModelProvider, question: string): Promise<void> {
  print(`Customer  ${question}`);
  const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: question }] }];
  let usage = NO_USAGE;
  let modelName = "";

  for (let step = 0; step < 3; step++) {
    let text = "";
    const toolCalls: ToolCall[] = [];
    const events = model.stream(
      { system: "You are the AI assistant of Bright Home.", messages, tools, maxOutputTokens: 300, tier: "smart" },
      AbortSignal.timeout(5000),
    );
    for await (const event of events) {
      if (event.type === "text") text += event.delta;
      else if (event.type === "tool_call") toolCalls.push(event.call);
      else {
        usage = addUsage(usage, event.usage);
        modelName = event.model;
      }
    }
    if (toolCalls.length === 0) {
      print(`Agent     ${text}`);
      break;
    }
    const results = toolCalls.map(({ id, name, input }) => {
      const content = runTool(name, input);
      print(`  tool  ${name}(${JSON.stringify(input)}) -> ${content}`);
      return { callId: id, ok: true, content };
    });
    messages.push({ role: "assistant", text, toolCalls }, { role: "tool", results });
  }
  const cost = costUsd(usage, priceOf(prices, modelName));
  print(`  cost  ${usage.inputTokens} in, ${usage.outputTokens} out = $${cost.toFixed(6)} (invented prices)\n`);
}

print("Bright Home is an invented company, and the model is a mock: rules, not intelligence.\n");

print("1. Answers written from what the tools return\n");
const model = MockModel.rules(rules);
await ask(model, "Hi, how much is a deep cleaning?");
await ask(model, "Hola, ¿pueden venir el martes?");
await ask(model, "Can you come on Wednesday?");
await ask(model, "Do you also repair roofs?");

print("2. A connection that is cut halfway ends in an error, not in half an answer\n");
try {
  await ask(MockModel.script([{ cut: "Our price is" }]), "How much is it?");
} catch (error) {
  const { code, message, retryable } = toAppError(error);
  print(`  error ${code}: ${message} (try again: ${retryable ? "yes" : "no"})\n`);
}

print("3. Logs without secrets or personal data\n");
logger.child("webhook", { tenantId: "bright-home", conversationId: "conv_1", runId: "run_1" }).error("Delivery failed", {
  customer: { email: "laura@example.test", phone: "+1 512 555 0199" },
  request: { headers: { authorization: "Bearer demo-key-123456" } },
  answer: '401 {"api_key":"demo-key-123456"}',
});

print("\n4. Similar texts, similar vectors (mock: it compares writing, not meaning)\n");
const compared = ["How much is a cleaning?", "Precio de la limpieza", "Parking permits"];
const {
  vectors: [question = [], ...others],
} = await new MockEmbeddings().embed(compared, "document");
others.forEach((vector, index) => {
  print(`  ${cosineSimilarity(question, vector).toFixed(2)}  "${compared[0]}" / "${compared[index + 1]}"`);
});
