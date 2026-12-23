/** The test cases of the support agent with their world, for whoever wants to check a change of its blueprint. */
import { fileURLToPath } from "node:url";
import type { EvalCase } from "@ai-agents/contracts";
import { loadCases, type EvalTarget } from "@ai-agents/evals";

/** Opening the world indexes its documents, so it is done when somebody asks, and once. */
let opened: Promise<{ target: EvalTarget; cases: EvalCase[] }> | undefined;

export function supportSuite(): Promise<{ target: EvalTarget; cases: EvalCase[] }> {
  opened ??= import("./target.ts").then(({ target }) => ({ target, cases: loadCases(fileURLToPath(new URL(".", import.meta.url)), target) }));
  return opened;
}
