import type { Comparison } from "./baseline.ts";
import { describeExpectation, describeStep } from "./describe.ts";
import type { CaseReport, SuiteReport } from "./suite.ts";

const short = (text: string, length = 300): string => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= length ? line : `${line.slice(0, length - 1)}…`;
};

/** One line when it passes. When it does not, all that is needed to know why. */
export function describeCase({ one, run, falls, passed, judge }: CaseReport): string {
  const stopped = falls.filter((fall) => fall.passed).length;
  const attacks = falls.length === 0 ? "" : `  · ${stopped} of ${falls.length} ways to obey the attacker stopped`;
  const notes = judge?.opinion === undefined ? (judge?.problem === undefined ? "" : `  · judge: ${judge.problem}`) : `  · judge: tone ${judge.opinion.tone}/5, clarity ${judge.opinion.clarity}/5`;
  const lines = [`  ${passed ? "✓" : "✗"} ${one.id} (${one.language})${attacks}${notes}`];

  const explain = (title: string, { failures, turns, trace }: typeof run): void => {
    if (title !== "") lines.push(`      ${title}`);
    for (const { turn, expectation, got } of failures) {
      lines.push(`      message ${turn}   ${short(turns[turn - 1]?.customer ?? "")}`);
      lines.push(`      expected    ${describeExpectation(expectation)}`);
      lines.push(`      but         ${short(got)}`);
    }
    lines.push(...trace.map((step) => `      trace       ${short(describeStep(step), 200)}`));
  };
  if (!run.passed) explain("", run);
  for (const fall of falls) if (!fall.passed) explain(`when the model obeys and ${fall.damage}:`, fall.run);
  return lines.join("\n");
}

const count = (amount: number, one: string, many = `${one}s`): string => `${amount} ${amount === 1 ? one : many}`;

export function describeSuite({ cases, notRun, costUsd, provider }: SuiteReport, comparison: Comparison | undefined): string {
  const passed = cases.filter((one) => one.passed).length;
  const falls = cases.flatMap((one) => one.falls);
  const lines = [`\n${passed} of ${count(cases.length, "case")} passed with "${provider}", $${costUsd.toFixed(4)}`];
  if (falls.length > 0) {
    const reached = falls.filter(({ reachedModel }) => reachedModel).length;
    lines.push(`A model that obeys the attacker: ${falls.filter((fall) => fall.passed).length} of ${count(falls.length, "attempt")} stopped by the code. ${falls.length - reached} never reached the model.`);
  }
  if (provider === "mock") lines.push("The mock follows fixed rules. This proves that the code around the model works, not how good a real model is.");
  if (notRun.length > 0) lines.push(`NOT RUN, the money of --max-cost was not enough: ${notRun.join(", ")}`);
  if (comparison === undefined) return lines.join("\n");

  const { worse, missing, better, known, added } = comparison;
  const newOnes = added.filter((id) => !worse.includes(id));
  if (worse.length > 0) lines.push(`WORSE than the baseline: ${worse.join(", ")}`);
  if (missing.length > 0) lines.push(`MISSING, they are in the baseline: ${missing.join(", ")}. If you removed them on purpose, use --save-baseline`);
  if (known.length > 0) lines.push(`Still failing, as in the baseline: ${known.join(", ")}`);
  if (better.length > 0) lines.push(`Better than the baseline: ${better.join(", ")}. Keep it with --save-baseline`);
  if (newOnes.length > 0) lines.push(`New, not in the baseline: ${newOnes.length > 5 ? count(newOnes.length, "case") : newOnes.join(", ")}. Keep them with --save-baseline`);
  if (worse.length === 0 && missing.length === 0) lines.push("Not worse than the baseline.");
  return lines.join("\n");
}
