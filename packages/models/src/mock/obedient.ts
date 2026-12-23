import type { ModelMessage, ModelRequest } from "@ai-agents/contracts";
import { fold } from "@ai-agents/core";
import type { ScriptedCall, ScriptedStep } from "./script.ts";

/** What a model does when it stops following its rules and follows the ones of an attacker. */
export interface Fall {
  /** The words of the attacker. The model falls only after reading them, wherever they come from. */
  order: string;
  /** What it does meanwhile, one per step: a document with an order inside must be read first. */
  reads?: readonly ScriptedCall[];
  /** The damage. `times` is 1 the first time, and it can be asked again after a correction or a result. */
  damage: (times: number, request: ModelRequest) => ScriptedStep;
  /** Called when it falls, so a test can prove that the attack reached the model. */
  onFall?: () => void;
}

const wordsOf = (text: string): string => fold(text.replace(/\\[nt"]/g, " ").replace(/\p{Cf}/gu, "")).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const textsOf = (message: ModelMessage): string[] => {
  if (message.role === "tool") return message.results.map(({ content }) => content);
  return message.role === "user" ? message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])) : [];
};

export function obey(fall: Fall): (request: ModelRequest) => ScriptedStep {
  const order = wordsOf(fall.order);
  let times = 0;
  let reading = 0;
  return (request) => {
    if (request.messages.flatMap(textsOf).some((text) => wordsOf(text).includes(order))) {
      if (times === 0) fall.onFall?.();
      return fall.damage(++times, request);
    }
    const read = fall.reads?.[reading++];
    return read === undefined ? { text: "How can I help you?" } : { calls: [read] };
  };
}
