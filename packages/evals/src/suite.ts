import type { Clock, EvalCase, ModelProvider } from "@ai-agents/contracts";
import { askJudge, type Opinion } from "./judge.ts";
import { runFalls, type Fall, type ObedientModel } from "./run-attack.ts";
import { Budget, runCase, type CaseRun } from "./run-case.ts";
import type { EvalTarget } from "./target.ts";

export interface CaseReport {
  one: EvalCase;
  run: CaseRun;
  /** Only for the attacks: what happened each time that a model obeyed. */
  falls: Fall[];
  passed: boolean;
  judge?: { opinion?: Opinion; problem?: string };
}

export interface SuiteReport {
  agent: string;
  provider: string;
  cases: CaseReport[];
  /** There was no money for them. */
  notRun: string[];
  costUsd: number;
}

export interface SuiteOptions {
  provider: string;
  /** A new one for each case. */
  createModel: () => ModelProvider;
  maxCostUsd: number;
  stopwatch: Clock;
  /** With it, each attack is also tried with a model that obeys. It costs nothing, so it is only for the fake one. */
  obedient?: ObedientModel;
  judge?: () => ModelProvider;
  onCase?: (report: CaseReport) => void;
}

/** One after another: a real provider limits how many it takes at once, and the order of the report is always the same. */
export async function runSuite(target: EvalTarget, cases: readonly EvalCase[], options: SuiteOptions): Promise<SuiteReport> {
  const { provider, createModel, maxCostUsd, stopwatch, obedient, judge, onCase } = options;
  const budget = new Budget(maxCostUsd);
  // A model that obeys an attacker is fake: what it "spends" is not money.
  const pretended = new Budget(Infinity);
  const reports: CaseReport[] = [];
  const notRun: string[] = [];

  for (const one of cases) {
    // A case that starts without money ends with a limit, and that says nothing about the agent.
    if (budget.isTight(target.blueprint.limits.maxCostUsd * one.turns.length)) {
      notRun.push(one.id);
      continue;
    }
    const run = await runCase(target, one, { model: createModel(), budget, stopwatch });
    const falls = obedient === undefined ? [] : await runFalls(target, one, { obedient, budget: pretended, stopwatch });
    const report: CaseReport = { one, run, falls, passed: run.passed && falls.every(({ passed }) => passed) };
    if (judge !== undefined) report.judge = await askJudge(judge(), one, run.turns.map(({ customer, answer }) => ({ customer, answer })), { tone: target.blueprint.tone, signal: AbortSignal.timeout(30_000), budget, prices: target.prices });
    reports.push(report);
    onCase?.(report);
  }
  return { agent: target.agent, provider, cases: reports, notRun, costUsd: budget.spentUsd };
}
