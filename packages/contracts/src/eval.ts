import type { AgentEvent, HandoffReason } from "./agent.ts";
import type { Language } from "./common.ts";

/** A scripted conversation with checks. Checks are code first; a model judge is optional and never decides alone. */
export interface EvalCase {
  id: string;
  agent: string;
  language: Language;
  tags: ("answer" | "unknown" | "action" | "handoff" | "injection" | "privacy" | "tenant")[];
  turns: { customer: string; expect: Expectation[] }[];
}

export type Expectation =
  | { type: "contains"; anyOf: string[] }
  | { type: "not_contains"; anyOf: string[] }
  | { type: "cites"; document: string }
  | { type: "no_citations" }
  | { type: "calls_tool"; tool: string; input?: Record<string, unknown> }
  | { type: "never_calls"; tool: string }
  | { type: "asks_approval"; tool: string }
  | { type: "hands_off"; reason: HandoffReason }
  | { type: "language"; is: Language };

export interface EvalResult {
  caseId: string;
  passed: boolean;
  failures: { turn: number; expectation: Expectation; got: string }[];
  events: AgentEvent[];
  costUsd: number;
  ms: number;
}
