import type { Guards } from "@ai-agents/contracts";
import { checkMessage } from "./input.ts";
import { openAnswer } from "./output.ts";
import { signalsIn } from "./signals.ts";

export interface GuardOptions {
  /** Longest message that the model reads. Default 4000 characters, about 700 words. */
  maxMessageChars?: number;
}

/** They keep nothing between two calls: one is enough for the whole program. */
export function createGuards({ maxMessageChars = 4000 }: GuardOptions = {}): Guards {
  return { checkMessage: (message) => checkMessage(message, maxMessageChars), signalsIn, openAnswer };
}
