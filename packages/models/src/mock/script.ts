import type { AppError, TokenUsage } from "@ai-agents/contracts";

export interface ScriptedCall {
  /** Default: call_1, call_2... in the order of the script. */
  id?: string;
  name: string;
  input: unknown;
  signature?: string;
}

/** What the model does in one step. */
export type ScriptedStep =
  /** Answers. The reason of the end follows from the content unless it is given. */
  | {
      text?: string;
      calls?: readonly ScriptedCall[];
      reason?: "end" | "tool_calls" | "max_tokens" | "refused";
      usage?: Partial<TokenUsage>;
    }
  /** Fails, maybe after saying something. */
  | { fails: AppError; after?: string }
  /** The connection closes halfway: the text arrives and the end never does. */
  | { cut: string }
  /** Says something, maybe nothing, and goes silent without closing. */
  | { hangs: string };
