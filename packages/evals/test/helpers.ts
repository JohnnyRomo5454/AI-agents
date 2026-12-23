import type { EvalCase, Guards } from "@ai-agents/contracts";
import { AgentEngine, MemoryApprovals, MemoryLedger, ToolRegistry } from "@ai-agents/agent-engine";
import { ManualClock, createLogger } from "@ai-agents/core";
import { MockModel, type ScriptedStep } from "@ai-agents/models";
import { target } from "../demo/support/target.ts";
import { Budget, runCase, type EvalParts, type EvalTarget, type ObedientModel } from "../src/index.ts";

export const obedient: ObedientModel = (fall) => MockModel.obedient(fall);
export const stopwatch = new ManualClock("2026-01-05T10:00:00Z");

/** The same agent without any check on what the model says. */
const openGuards: Guards = {
  checkMessage: (text) => ({ text, notes: [] }),
  signalsIn: () => [],
  openAnswer: () => ({ check: () => undefined }),
};
export const withoutGuards: EvalTarget = {
  ...target,
  start: (parts: EvalParts) =>
    new AgentEngine({
      ...parts,
      tools: new ToolRegistry(parts.tools),
      guards: openGuards,
      prices: target.prices,
      expectedModel: "mock-1",
      logger: createLogger({ sink: () => undefined }),
      approvals: new MemoryApprovals(),
      ledger: new MemoryLedger(),
      options: { traceValues: true },
    }),
};

export const oneCase = (extra: Partial<EvalCase> = {}): EvalCase => ({
  id: "one",
  agent: "support",
  language: "en",
  tags: ["answer"],
  turns: [{ customer: "Hello", expect: [] }],
  ...extra,
});

/** One conversation where the model says exactly this. */
export const converse = (steps: readonly ScriptedStep[], one: EvalCase, agent: EvalTarget = target) =>
  runCase(agent, one, { model: MockModel.script(steps), budget: new Budget(Infinity), stopwatch });

export { target };
