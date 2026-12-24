import type {
  ActionLedger,
  AgentBlueprint,
  AgentEvent,
  ApprovalStore,
  Clock,
  Guards,
  Language,
  ModelMessage,
  ModelProvider,
  ReserveBudget,
  Timestamp,
  TraceSink,
} from "@ai-agents/contracts";
import type { Logger, ModelPrices } from "@ai-agents/core";
import type { ToolRegistry } from "./registry.ts";

export interface EngineDeps {
  model: ModelProvider;
  tools: ToolRegistry;
  prices: ModelPrices;
  /** Name, in `prices`, of the model that will probably answer. Its price is used before each call, when the real one is unknown. */
  expectedModel: string;
  clock: Clock;
  logger: Logger;
  /** What reaches the model and what leaves it. Required: an agent without them can say anything. */
  guards: Guards;
  approvals: ApprovalStore;
  ledger: ActionLedger;
  reserveBudget: ReserveBudget;
  trace?: TraceSink;
  options?: EngineOptions;
}

export interface EngineOptions {
  /** Longest answer of the model in one step. Default 1000. */
  maxOutputTokens?: number;
  /** What the model reads of a tool result. Default 8000. */
  maxResultChars?: number;
  /** Latest turns sent whole to the model; the older ones are summarized. Default 24000. */
  maxHistoryChars?: number;
  /** Default: a digest made by code. */
  summarize?: (messages: readonly ModelMessage[]) => string | Promise<string>;
  /** How long an approval waits. Default 30 minutes for the customer and 24 hours for the staff. */
  approvalMs?: { customer: number; staff: number };
  /** Tries of a model call that failed before saying anything. Default 2. */
  modelAttempts?: number;
  /** Default 500. */
  retryDelayMs?: number;
  /** Writes in the trace what people and tools said, still without secrets or contact data. Default false. */
  traceValues?: boolean;
}

interface RunBase {
  /** One per request, and the same one when that request is processed again: it is what prevents doing things twice. */
  runId: string;
  conversationId: string;
  blueprint: AgentBlueprint;
  /** Language of the conversation so far. */
  language: Language;
  /** Everything before this request, oldest first. */
  history: readonly ModelMessage[];
  signal?: AbortSignal;
}

export interface MessageInput extends RunBase {
  /** What the customer wrote. */
  message: string;
  /** When the customer wrote it. A "yes" older than the question does not answer it. */
  sentAt?: Timestamp;
  /** For a button: when its question was asked. The button of an older question does not answer the one that waits. */
  askedAt?: Timestamp;
}

export interface DecisionInput extends RunBase {
  /** An approval that waits for the staff. */
  approvalId: string;
  approved: boolean;
}

/** The events of one run. Can be read once. Always ends with `finished`, unless the reader leaves before. */
export interface AgentRun extends AsyncIterable<AgentEvent> {
  /** What this run adds to the history. Complete once `finished` arrives. */
  readonly messages: readonly ModelMessage[];
}
