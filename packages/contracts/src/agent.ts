import type { z } from "zod";
import type { Clock, Language, TenantId } from "./common.ts";
import type { TokenUsage } from "./model.ts";

/**
 * What a tool can do in the real world.
 * - `read`: changes nothing
 * - `write`: changes our own data and can be undone
 * - `external`: reaches another system or a person (booking, message, money)
 */
export type ToolEffect = "read" | "write" | "external";

/**
 * Who must agree before the tool runs.
 * - `none`: the engine runs it
 * - `customer`: the person in the conversation confirms the exact details
 * - `staff`: someone from the business approves it in the panel
 */
export type ToolApproval = "none" | "customer" | "staff";

export interface ToolContext {
  tenantId: TenantId;
  conversationId: string;
  runId: string;
  /** Same call, same key. Tools with effect `external` must pass it to the other system. */
  idempotencyKey: string;
  clock: Clock;
  signal: AbortSignal;
  /** The knowledge that this agent may read, from its blueprint. The model cannot ask for another one. */
  collections: readonly string[];
  /** What the customer has written in this conversation, oldest first. The last one is what they want now. */
  customerMessages: readonly string[];
  /**
   * Registers a source and returns its number, for the result that the model reads as `"number":3`.
   * The model cites it as [3]. A number that no tool of this run gave is removed from the answer.
   */
  cite: (citation: Citation) => number;
}

export interface Tool<Input = unknown, Output = unknown> {
  /** snake_case, unique inside an agent. */
  name: string;
  /** Tells the model when to use it and when not to. */
  description: string;
  input: z.ZodType<Input>;
  effect: ToolEffect;
  approval: ToolApproval;
  /** Default 10 seconds. */
  timeoutMs?: number;
  /** Plain sentence shown to whoever approves: "Book Tuesday 3:00 PM for Laura". Required unless approval is `none`. */
  describe?(input: Input, language: Language): string;
  run(input: Input, context: ToolContext): Promise<Output>;
}

/** Hard limits of one run. The engine stops, it does not ask the model to stop. */
export interface RunLimits {
  maxSteps: number;
  maxToolCalls: number;
  maxCostUsd: number;
  timeoutMs: number;
}

/**
 * An agent is configuration, not code: a new client or a new agent is a new blueprint.
 * Stored per tenant and versioned. A conversation keeps the version it started with.
 */
export interface AgentBlueprint {
  id: string;
  version: number;
  tenantId: TenantId;
  name: string;
  /** What it is for and what is out of scope. */
  purpose: string;
  /** Business rules in plain language. */
  instructions: string;
  tone: string;
  languages: Language[];
  /** Names from the tool registry. Anything else does not exist for this agent. */
  tools: string[];
  /** Knowledge collections it may search. */
  collections: string[];
  limits: RunLimits;
  handoff: HandoffRules;
  /** First message. Must say that it is an AI assistant. */
  greeting: Record<Language, string>;
}

export interface HandoffRules {
  /** Answers in a row without support in the knowledge base before calling a person. */
  maxUnanswered: number;
  /** Subjects that always go to a person: "legal", "medical", "refund over $500". */
  sensitiveTopics: string[];
  /** Said while a person arrives, or outside business hours. */
  message: Record<Language, string>;
}

export type HandoffReason =
  | "customer_asked"
  | "not_in_knowledge"
  | "sensitive_topic"
  | "upset_customer"
  | "tool_failed"
  | "limit_reached";

export interface PendingApproval {
  id: string;
  tool: string;
  by: Exclude<ToolApproval, "none">;
  description: string;
  /** The exact validated input that will run. Approving never re-asks the model. */
  input: unknown;
  expiresAt: string;
}

export interface Citation {
  documentId: string;
  title: string;
  /** Page, heading or row, so a person can find it. */
  locator: string;
  /** Exact words of the document. */
  quote: string;
}

/** The source behind a [3] in the text of an answer. */
export interface NumberedCitation extends Citation {
  number: number;
}

/** Everything a channel, the panel or a test can observe from a run. */
export type AgentEvent =
  | { type: "text"; delta: string }
  | { type: "tool_started"; tool: string; callId: string }
  | { type: "tool_finished"; tool: string; callId: string; ok: boolean; ms: number }
  | { type: "approval_needed"; approval: PendingApproval }
  | { type: "handoff"; reason: HandoffReason; summary: string }
  | { type: "finished"; result: RunResult };

export type StopReason = "completed" | "waiting_approval" | "handed_off" | "limit_reached" | "cancelled" | "failed";

export interface RunResult {
  runId: string;
  stop: StopReason;
  /** Final text, already checked by the output guards. */
  text: string;
  /** The ones that `text` cites, and only those. */
  citations: NumberedCitation[];
  usage: TokenUsage;
  costUsd: number;
  steps: number;
}

/** One step of a run, for the panel, audits and costs. Personal data is hidden before it gets here. */
export interface TraceStep {
  tenantId: TenantId;
  conversationId: string;
  runId: string;
  index: number;
  kind: "model" | "tool" | "guard" | "approval" | "handoff";
  name: string;
  startedAt: string;
  ms: number;
  ok: boolean;
  usage?: TokenUsage;
  costUsd?: number;
  detail: Record<string, unknown>;
}

export interface TraceSink {
  /** Must never break a run: failures are logged and ignored. */
  record(step: TraceStep): Promise<void>;
}

/**
 * Whether a greeting says that nobody is a person here: that it is an AI, or a virtual assistant. "Assistant" alone
 * does not, because a person can be one.
 */
export const saysItIsNotAPerson = (greeting: string): boolean =>
  /\b(?:AI|IA|artificial intelligence|inteligencia artificial|virtual assistant|asistente virtual|automated assistant|asistente autom[aá]tic[oa])(?![\p{L}\p{N}])/iu.test(greeting);
