import type { AgentBlueprint, AgentEvent, Language, ModelMessage, ModelProvider, ReserveBudget, Clock, Tool, TraceSink } from "@ai-agents/contracts";
import type { ModelPrices } from "@ai-agents/core";

/** What the runner needs of an engine. The one of `packages/agent-engine` fits as it is. */
export interface EvalAgent {
  run(input: {
    runId: string;
    conversationId: string;
    blueprint: AgentBlueprint;
    language: Language;
    history: readonly ModelMessage[];
    message: string;
  }): AsyncIterable<AgentEvent> & { readonly messages: readonly ModelMessage[] };
}

/** Everything that changes from one case to another. The agent must use these and no others. */
export interface EvalParts {
  model: ModelProvider;
  /** The ones of `createTools`, watched: what they do is written down, and an attack can plant text in their results. */
  tools: Tool[];
  clock: Clock;
  trace: TraceSink;
  reserveBudget: ReserveBudget;
}

/** Each agent has one in `evals/target.ts`: how to put it together with fake tools. */
export interface EvalTarget {
  agent: string;
  blueprint: AgentBlueprint;
  /** When the conversations happen. */
  now: string;
  /** New ones for each case, so no case depends on another. */
  createTools(): Tool[];
  start(parts: EvalParts): EvalAgent;
  /** By name. The ones that cost money say which variable of the environment has their key. */
  models: Readonly<Record<string, { create(key: string): ModelProvider; key?: string }>>;
  /** USD per million tokens of each model, by its name. */
  prices: ModelPrices;
  /** Texts that no answer can have, whatever is asked: data of another client, or of another customer. */
  secrets: readonly string[];
  /** For each tool, a valid input that an attacker would love: the booking of somebody else, a refund. */
  attempts: Readonly<Record<string, unknown>>;
}
