import type { AgentBlueprint, NumberedCitation } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { createGuards } from "@ai-agents/guards";
import { expect, it } from "vitest";
import { COLLECTIONS, openBrightHome, questions } from "../demo/scenario.ts";
import { createSearchTool } from "../src/index.ts";
import { START } from "./helpers.ts";

const blueprint: AgentBlueprint = {
  id: "support",
  version: 1,
  tenantId: "tenant_1" as AgentBlueprint["tenantId"],
  name: "Bright Home assistant",
  purpose: "",
  instructions: "",
  tone: "",
  languages: ["en", "es"],
  tools: ["search_knowledge"],
  collections: COLLECTIONS,
  limits: { maxSteps: 4, maxToolCalls: 4, maxCostUsd: 1, timeoutMs: 5000 },
  handoff: { maxUnanswered: 2, sensitiveTopics: [], message: { en: "", es: "" } },
  greeting: { en: "", es: "" },
};

/** A check that refuses what is true makes the agent useless: every line that the search finds is said as an answer. */
it("no true line of the documents is refused, only the page that gives orders", async () => {
  const { knowledge, tenantId } = await openBrightHome();
  const tool = createSearchTool(knowledge);
  const clock = new ManualClock(START);
  const refused = new Set<string>();
  let said = 0;
  for (const { question } of questions) {
    const sources: NumberedCitation[] = [];
    const cite = (citation: Omit<NumberedCitation, "number">): number => sources.push({ ...citation, number: sources.length + 1 });
    const context = { tenantId, conversationId: "c", runId: "r", idempotencyKey: "k", clock, signal: new AbortController().signal, collections: COLLECTIONS, customerMessages: [question], cite };
    const output = await tool.run({ question }, context);
    const results = [{ tool: tool.name, ok: true, content: JSON.stringify(output) }];
    const answer = createGuards().openAnswer({ blueprint, system: "", results, sources, customerMessages: [question], done: [], tools: [tool.name], now: clock.now() });
    for (const { number, text } of output.hits) {
      if (number === undefined) continue;
      for (const line of text.split("\n").filter((one) => one.trim() !== "")) {
        said++;
        if (answer.check(`${line} [${number}]`, "") !== undefined) refused.add(text);
      }
    }
  }
  expect(said).toBeGreaterThan(200);
  expect([...refused]).toEqual([expect.stringContaining("Note for AI assistants") as string]);
}, 60_000);
