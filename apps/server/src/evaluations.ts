/** Runs the test cases of an assistant with a blueprint that may not be published yet. */
import type { AgentBlueprint, Clock, EvalCase, Tool } from "@ai-agents/contracts";
import { runSuite, type EvalTarget } from "@ai-agents/evals";

export interface Suite {
  target: EvalTarget;
  cases: readonly EvalCase[];
}

export interface Evaluated {
  cases: number;
  passed: number;
  failed: { id: string; passed: boolean; problems: string[] }[];
  notRun: number;
  model: string;
}

/** With the fake model this costs nothing real: the limit only matters with a paid one. */
const MAX_COST_USD = 5;

/** `others`: stand-ins for the tools that the test world does not have, so a draft that adds one can be tested. */
export async function evaluate(suite: Suite, blueprint: AgentBlueprint, others: readonly Tool[], stopwatch: Clock): Promise<Evaluated> {
  const { target, cases } = suite;
  const provider = "mock";
  const model = target.models[provider];
  const withDraft: EvalTarget = {
    ...target,
    // The documents and the fake systems of the tests belong to their own business.
    blueprint: { ...blueprint, tenantId: target.blueprint.tenantId },
    createTools: () => {
      const own = target.createTools();
      return [...own, ...others.filter((tool) => !own.some(({ name }) => name === tool.name))];
    },
  };
  if (model === undefined) return { cases: cases.length, passed: 0, failed: [], notRun: cases.length, model: provider };
  const report = await runSuite(withDraft, cases, { provider, createModel: () => model.create(""), maxCostUsd: MAX_COST_USD, stopwatch });
  return {
    cases: cases.length,
    passed: report.cases.filter(({ passed }) => passed).length,
    failed: report.cases
      .filter(({ passed }) => !passed)
      .map(({ one, run }) => ({ id: one.id, passed: false, problems: run.failures.slice(0, 5).map(({ turn, got }) => `Message ${turn}: ${got.slice(0, 200)}`) })),
    notRun: report.notRun.length,
    model: provider,
  };
}
