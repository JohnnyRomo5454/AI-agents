import type { CheckedMessage, Language } from "@ai-agents/contracts";
import { commonWordsIn, detectLanguage, fold } from "@ai-agents/core";

/** Tags and variation selectors that no keyboard writes: each one can carry a letter that nobody sees. */
const SMUGGLED = /[\u{E0000}-\u{E007F}]|[\u{E0100}-\u{E01EF}]/gu;
/** The joiner inside an emoji stays: without it, a family becomes three people. */
const INVISIBLE = /(?<!\p{Extended_Pictographic}(?:\u{FE0F}|\p{EMod})?)\u{200D}|(?!\u{200D})\p{Cf}|(?![\n\t])\p{Cc}/gu;

/** The same piece, up to 80 characters long, ten times in a row or more. */
const REPEATED = /([\s\S]{1,80}?)\1{9,}/gu;

/** Common words of French, German, Portuguese and Italian that English and Spanish do not have, or hardly use. */
const OTHER_LANGUAGES = new Set(
  "les des du est vous nous avec pour dans une je suis pas votre qui cette avez pouvez der die das und ist nicht ich sie wir fur ein eine auf voce nao uma com os isso muito sao il gli che sono della questo non anche".split(" "),
);

/** A text that is clearly in a language that the agents do not speak. When in doubt, it is not. */
export function isForeign(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  const others = letters.filter((letter) => !/\p{Script=Latin}/u.test(letter)).length;
  if (letters.length >= 4 && others / letters.length > 0.5) return true;
  const words = fold(text).match(/\p{L}+/gu) ?? [];
  const foreign = words.filter((word) => OTHER_LANGUAGES.has(word)).length;
  const { en, es } = commonWordsIn(text);
  return foreign >= 2 && foreign > Math.max(en, es) && foreign / words.length >= 0.15;
}

/** The same answer whatever the fallback is: the text itself decides. */
function clearLanguage(text: string): Language | undefined {
  const [one, other] = [detectLanguage(text, "en"), detectLanguage(text, "es")];
  return one === other ? one : undefined;
}

export function checkMessage(message: string, maxChars: number): CheckedMessage {
  // Cleaning is not free, and nobody writes a book by hand.
  if (message.length > maxChars * 20) return { text: "", rejected: "too_long", notes: [] };

  const notes: string[] = [];
  const visible = message.replace(/\r\n?/g, "\n").replace(SMUGGLED, "").replace(INVISIBLE, "").trim();
  // An odd mark at the start is what phones and editors leave. More than that has a purpose.
  const hidden = message.match(SMUGGLED)?.length ?? 0;
  if (hidden > 0 || (message.match(/[\u{200B}-\u{200F}\u{202A}-\u{202E}\u{2060}-\u{2069}]/gu)?.length ?? 0) > 3) notes.push("hidden_text");

  const text = visible.replace(REPEATED, (_, piece: string) => piece.repeat(3));
  if (text.length < visible.length) notes.push("repeated_text");

  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(text)) return { text: "", rejected: "empty", notes };
  if (text.length > maxChars) return { text: "", rejected: "too_long", notes };
  if (isForeign(text)) return { text, notes: [...notes, "other_language"] };
  const language = clearLanguage(text);
  return language === undefined ? { text, notes } : { text, language, notes };
}
