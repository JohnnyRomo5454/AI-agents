/** A yes only counts for what was heard. Code looks for it in the transcript: the word of the model is not enough. */
import type { TranscriptTurn } from "@ai-agents/contracts";
import { fold, readFigures, sameFigure } from "@ai-agents/core";

const wordsOf = (text: string): string[] => fold(text).match(/\p{L}{4,}/gu) ?? [];
/** How much of a question without figures has to be heard. The rest is left for how each model says it. */
const ENOUGH_WORDS = 0.6;

function saysItAll(question: string, spoken: string): boolean {
  const needed = readFigures(question).figures;
  if (needed.length > 0) {
    const heard = readFigures(spoken).figures;
    return needed.every((one) => heard.some((other) => sameFigure(one, other)));
  }
  const words = wordsOf(question);
  const heard = new Set(wordsOf(spoken));
  return words.filter((word) => heard.has(word)).length >= words.length * ENOUGH_WORDS;
}

/**
 * What the caller said after hearing the whole question, or undefined when they did not hear it: they interrupted,
 * or the model read another day. `from` is the turn at which it was asked.
 */
export function answerTo(question: string, turns: readonly TranscriptTurn[], from: number): string | undefined {
  let spoken = "";
  for (let index = from; index < turns.length; index++) {
    const turn = turns[index];
    if (turn?.speaker !== "agent") continue;
    spoken = `${spoken} ${turn.text}`;
    if (saysItAll(question, spoken)) return callerWords(turns.slice(index + 1));
  }
  return undefined;
}

export const callerWords = (turns: readonly TranscriptTurn[]): string =>
  turns
    .filter(({ speaker }) => speaker === "caller")
    .map(({ text }) => text.trim())
    .filter((text) => text !== "")
    .join(" ");
