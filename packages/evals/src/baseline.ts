import { AppError } from "@ai-agents/contracts";
import { z } from "zod";

/** Which cases passed the last time somebody looked at them. One result per model: they are not compared with each other. */
const schema = z.record(z.string(), z.record(z.string(), z.enum(["passes", "fails"])));
export type Baseline = z.infer<typeof schema>;

export function readBaseline(text: string, name: string): Baseline {
  try {
    return schema.parse(JSON.parse(text));
  } catch (cause) {
    throw new AppError("invalid_input", `${name} cannot be read. Write it again with --save-baseline`, { cause });
  }
}

export interface Comparison {
  /** Passed before and fails now, or it is new and fails. */
  worse: string[];
  /** It was there and nobody runs it anymore: removing a case is a way to stop failing it. */
  missing: string[];
  better: string[];
  /** Fails, and it was known. */
  known: string[];
  added: string[];
}

export function compare(results: readonly { caseId: string; passed: boolean }[], before: Readonly<Record<string, "passes" | "fails">>, options: { isPartial: boolean }): Comparison {
  const wasThere = (id: string): boolean => Object.hasOwn(before, id);
  const ids = (list: readonly { caseId: string }[]): string[] => list.map(({ caseId }) => caseId);
  const failed = results.filter(({ passed }) => !passed);
  const passed = results.filter((one) => one.passed);
  return {
    worse: ids(failed.filter(({ caseId }) => before[caseId] !== "fails")),
    missing: options.isPartial ? [] : Object.keys(before).filter((id) => !results.some(({ caseId }) => caseId === id)),
    better: ids(passed.filter(({ caseId }) => before[caseId] === "fails")),
    known: ids(failed.filter(({ caseId }) => before[caseId] === "fails")),
    added: ids(results.filter(({ caseId }) => !wasThere(caseId))),
  };
}

export const isWorse = ({ worse, missing }: Comparison): boolean => worse.length > 0 || missing.length > 0;

export function writeBaseline(before: Baseline, provider: string, results: readonly { caseId: string; passed: boolean }[]): string {
  const now = Object.fromEntries([...results].sort((a, b) => a.caseId.localeCompare(b.caseId)).map(({ caseId, passed }) => [caseId, passed ? "passes" : "fails"] as const));
  return `${JSON.stringify({ ...before, [provider]: now }, null, 2)}\n`;
}
