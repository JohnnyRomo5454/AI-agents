import type { AgentBlueprint, HandoffReason } from "./agent.ts";
import type { Language } from "./common.ts";
import type { ModelMessage, ModelTool } from "./model.ts";

/**
 * One action asked by a model that is not ours: the one of a voice platform. It passes through the same registry,
 * permissions, approvals, ledger and limits as an action of our own model. The engine implements it.
 */
export interface ActionRunner {
  act(input: ActionInput): Promise<ActionReport>;
  /** What that model can ask for, as JSON Schema: the tools of the blueprint, a person, and the yes of the customer. */
  actionsOf(blueprint: Pick<AgentBlueprint, "id" | "tools">): ModelTool[];
}

export interface ActionInput {
  /** The same one when the same request arrives again. */
  runId: string;
  conversationId: string;
  blueprint: AgentBlueprint;
  language: Language;
  /** What `messages` gave in the earlier actions of this conversation, oldest first. */
  history: readonly ModelMessage[];
  /**
   * What the customer has said since the earlier action. Code reads in it whether they accept what was asked, call
   * for a person or bring up a subject that is for one: the word of the other model is not enough.
   */
  said: string;
  call: { name: string; input: unknown };
}

export interface ActionReport {
  /**
   * - `done`: it ran, and `data` is its result
   * - `not_done`: nothing happened, and `reason` says why
   * - `needs_yes`: nothing happened yet, and `text` is the question for the customer
   * - `needs_staff`: nothing happened yet: somebody of the team has to approve it
   * - `handed_off`: it is for a person
   * - `limit_reached`: this agent cannot do more in this turn
   */
  status: "done" | "not_done" | "needs_yes" | "needs_staff" | "handed_off" | "limit_reached";
  /** The one that ran or is waiting. For a yes, the one that was accepted. */
  tool: string;
  /** Validated. Absent when it was not valid. */
  input?: unknown;
  data?: unknown;
  /** For the model, never for the customer. */
  reason?: string;
  /** For the customer. Empty when there is nothing to say besides the result. */
  text: string;
  /** What is waiting for a yes: "book a deep cleaning on ...". */
  description?: string;
  handoff?: { reason: HandoffReason; summary: string };
  /** To add to the history. */
  messages: ModelMessage[];
}
