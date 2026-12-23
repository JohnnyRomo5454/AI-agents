/** A conversation in the terminal. No keys, no network, same output every time. */
import type { ModelMessage } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { target } from "./evals/target.ts";

const { blueprint, now } = target;
const model = target.models.mock?.create("");
if (model === undefined) throw new Error("There is no mock model");
const agent = target.start({
  model,
  tools: target.createTools(),
  clock: new ManualClock(now),
  trace: { record: async () => undefined },
  reserveBudget: async () => ({ settle: async () => undefined }),
});

console.log(`Agent     ${blueprint.greeting.en}\n`);
const history: ModelMessage[] = [];
for (const [index, message] of ["What is the status of my request?", "REQ-1 status, please", "I want to talk to a person"].entries()) {
  console.log(`Customer  ${message}`);
  const run = agent.run({ runId: `run-${index}`, conversationId: "demo", blueprint, language: "en", history: [...history], message });
  for await (const event of run) {
    if (event.type === "tool_finished") console.log(`    · ${event.tool} (${event.ok ? "ok" : "failed"})`);
    if (event.type === "handoff") console.log(`    · a person is called: ${event.reason}`);
    if (event.type === "finished") console.log(`Agent     ${event.result.text}\n`);
  }
  history.push(...run.messages);
}
