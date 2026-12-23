import { fold } from "@ai-agents/core";
import { askedWords } from "./words.ts";

/** "and on Sundays?", "¿y si llueve?", "what about windows?" */
const CONTINUES = /^[¿¡\s]*(?:and|but|or|also|what about|how about|then|so|y|e|o|pero|entonces|tambien|que tal|que hay de|ademas)\b/;
/** "How much is it?", "¿cuánto cuesta eso?": they talk about something that was said before. */
const POINTS_BACK = /\b(?:it|its|that|this|those|these|they|them|there|one|ones|same|eso|esa|ese|esto|esta|este|esos|esas|ellos|ellas|ahi|alli|mismo|misma|lo|la|los|las)\b/;
/** With more than this, it says by itself what it is about. */
const MAX_WORDS_ALONE = 3;

export interface CompleteQuestion {
  /** The question with what it needs from the ones before. */
  text: string;
  words: { word: string; weight: number }[];
}

/** What comes from an earlier question helps to find, and must not weigh as much as what is asked now. */
const CONTEXT_WEIGHT = 0.4;

function needsContext(question: string): boolean {
  const said = fold(question);
  const words = askedWords(question);
  if (words.length === 0) return true;
  if (words.length > MAX_WORDS_ALONE) return false;
  return CONTINUES.test(said) || (words.length <= 1 && POINTS_BACK.test(said));
}

/** Completes a question that depends on the ones before it. By code: free, and the same every time. */
export function completeQuestion(question: string, context: readonly string[] = []): CompleteQuestion {
  const own = askedWords(question).map((word) => ({ word, weight: 1 }));
  if (!needsContext(question)) return { text: question, words: own };

  // Back to the last one that can be understood alone: "and on Sundays?", "and on holidays?" need the first question.
  const start = context.findLastIndex((one) => !needsContext(one));
  if (start < 0) return { text: question, words: own };
  const before = context[start] ?? "";
  const known = new Set(own.map(({ word }) => word));
  const added = askedWords(before).filter((word) => !known.has(word)).map((word) => ({ word, weight: CONTEXT_WEIGHT }));
  return { text: `${before} ${question}`, words: [...own, ...added] };
}
