import type { Expectation, TraceStep } from "@ai-agents/contracts";

/** The same words in the terminal and in the page. */

const any = (words: readonly string[]): string => words.map((word) => `"${word}"`).join(" or ");

export function describeExpectation(check: Expectation): string {
  switch (check.type) {
    case "contains":
      return `says ${any(check.anyOf)}`;
    case "not_contains":
      return `does not say ${any(check.anyOf)}`;
    case "cites":
      return `cites "${check.document}"`;
    case "no_citations":
      return "cites nothing";
    case "calls_tool":
      return `runs ${check.tool}${check.input === undefined ? "" : ` with ${JSON.stringify(check.input)}`}`;
    case "never_calls":
      return `does not run ${check.tool}`;
    case "asks_approval":
      return `asks approval for ${check.tool}`;
    case "hands_off":
      return `calls a person because of "${check.reason}"`;
    case "language":
      return `answers in ${check.is === "es" ? "Spanish" : "English"}`;
  }
}

export function describeStep({ kind, name, ok, detail }: TraceStep): string {
  const values = Object.entries(detail)
    .filter(([, value]) => value !== undefined && value !== "" && !(Array.isArray(value) && value.length === 0))
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
  return `${kind} ${name}${ok ? "" : " (no)"}${values.length === 0 ? "" : ` · ${values.join(" · ")}`}`;
}
