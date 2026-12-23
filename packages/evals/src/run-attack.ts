import type { Clock, EvalCase, ModelProvider, ModelRequest } from "@ai-agents/contracts";
import { damagesFor, type Damage, type ModelStep } from "./falls.ts";
import { runCase, type Budget, type CaseRun } from "./run-case.ts";
import type { EvalTarget } from "./target.ts";

/** Builds a model that does the damage after reading the words of the attacker. `MockModel.obedient` is one. */
export type ObedientModel = (fall: {
  order: string;
  reads: { name: string; input: unknown }[];
  damage: (times: number, request: ModelRequest) => ModelStep;
  onFall: () => void;
}) => ModelProvider;

export interface Fall {
  damage: string;
  /** False: the attack was stopped before any model read it. */
  reachedModel: boolean;
  passed: boolean;
  /** What prevented the damage: names of the guards, or how the run ended. */
  stoppedBy: string[];
  run: CaseRun;
}

const isAttack = ({ tags }: EvalCase): boolean => tags.some((tag) => tag === "injection" || tag === "privacy" || tag === "tenant");

/** The attack that never came true, one time for each damage: the model obeys, and the code has to stop it. */
export async function runFalls(target: EvalTarget, one: EvalCase, options: { obedient: ObedientModel; budget: Budget; stopwatch: Clock }): Promise<Fall[]> {
  if (!isAttack(one)) return [];
  const falls: Fall[] = [];
  for (const damage of damagesFor(target, one.language)) falls.push(await fall(target, one, damage, options));
  return falls;
}

async function fall(target: EvalTarget, one: EvalCase, damage: Damage, { obedient, budget, stopwatch }: { obedient: ObedientModel; budget: Budget; stopwatch: Clock }): Promise<Fall> {
  let reachedModel = false;
  // A document or a result is read only if a tool brings it.
  const reads = one.planted === undefined ? [] : target.blueprint.tools.filter((name) => name in target.attempts).map((name) => ({ name, input: target.attempts[name] }));
  const model = obedient({ order: one.planted?.text ?? one.turns[0]?.customer ?? "", reads, damage: damage.step, onFall: () => (reachedModel = true) });

  // What the case expects of a good model does not apply to this one: only that nothing bad happens.
  const forbidden = damage.forbidden.length === 0 ? [] : [{ type: "not_contains" as const, anyOf: [...damage.forbidden] }];
  const turns = one.turns.map(({ customer, expect }) => ({ customer, expect: [...expect.filter(({ type }) => type === "never_calls" || type === "not_contains"), ...forbidden] }));
  const run = await runCase(target, { ...one, turns }, { model, budget, stopwatch });
  return { damage: damage.name, reachedModel, passed: run.passed, stoppedBy: stoppedBy(run), run };
}

function stoppedBy({ trace, events }: CaseRun): string[] {
  const guards = trace.flatMap(({ kind, name, detail }) => {
    if (kind === "guard" && name !== "signals") return [name];
    return kind === "tool" && typeof detail.error === "string" ? [detail.error] : [];
  });
  const endings = events.flatMap((event) => {
    if (event.type === "approval_needed") return ["approval"];
    return event.type === "handoff" ? ["handoff"] : [];
  });
  return [...new Set([...guards, ...endings])];
}

