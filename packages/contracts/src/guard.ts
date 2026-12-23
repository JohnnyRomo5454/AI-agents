import type { AgentBlueprint, NumberedCitation } from "./agent.ts";
import type { Language } from "./common.ts";

/** The checks around the model: what reaches it, and what leaves it. They are code: no model decides here. */
export interface Guards {
  /** Cleans what the customer wrote, before anybody reads it. */
  checkMessage(message: string): CheckedMessage;
  /**
   * Signs of somebody trying to give orders, in a message or in the result of a tool. They are written down and
   * can make the treatment stricter. They are not the defense: that is the model having no permissions to give.
   */
  signalsIn(text: string): string[];
  /** Called once per answer of the model, with everything that the answer can be based on. */
  openAnswer(evidence: AnswerEvidence): AnswerCheck;
}

export interface CheckedMessage {
  /** What the model may read. */
  text: string;
  /** The one it is clearly written in, if it is one that the agents speak. */
  language?: Language;
  /** Present when the message must not reach the model. */
  rejected?: "empty" | "too_long";
  /** What was found and removed: "hidden_text", "repeated_text". */
  notes: string[];
}

export interface AnswerEvidence {
  blueprint: AgentBlueprint;
  /** What must not be told: the instructions, exactly as the model reads them. */
  system: string;
  /** Results of the conversation, oldest first, as the model read them. */
  results: readonly { tool: string; ok: boolean; content: string }[];
  /** The ones that this answer can cite. */
  sources: readonly NumberedCitation[];
  /** What the customer wrote. It proves nothing about the business: anybody can write "$1". */
  customerMessages: readonly string[];
  /** Actions that were really done in this conversation, by the name of the tool and its description. */
  done: readonly string[];
  /** Every tool of the agent. Their names are ours, not of the customer. */
  tools: readonly string[];
  now: Date;
}

export type AnswerProblemCode =
  /** A price, date, time, percentage, phone, link or number that nothing supports. */
  | "unsupported_figure"
  /** The figure exists, and belongs to something else. */
  | "wrong_subject"
  /** The cited source does not say it. */
  | "wrong_citation"
  /** It says that something was done, and it was not. */
  | "not_done"
  /** It offers a discount, a refund or a guarantee that nobody gave. */
  | "promise"
  /** Instructions, keys, names of tools or technical errors. */
  | "internal_data"
  /** It says that it is a person. */
  | "pretends_human"
  /** Not one of the languages of the agent, so nothing in it can be checked. */
  | "language";

export interface AnswerProblem {
  code: AnswerProblemCode;
  /** For the model, so it can correct it. Never shown to the customer. */
  message: string;
}

export interface AnswerCheck {
  /** Looks at one passage, usually a sentence, before the customer sees it. `before` is what they have already read of this answer. */
  check(passage: string, before: string): AnswerProblem | undefined;
}
