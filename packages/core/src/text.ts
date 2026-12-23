import type { Language } from "@ai-agents/contracts";

/** Lowercase, no accents, straight apostrophes and single spaces: "¿Cuánto   cuesta?" -> "¿cuanto cuesta?" */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/[’‘]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Matches whole words or phrases only, so "ya" is not found inside "playa". Use on folded text. */
export function phrasePattern(phrase: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(fold(phrase))}(?![\\p{L}\\p{N}])`, "gu");
}

/** One line without control or invisible characters, which can hide text from the person who reads it. */
export function cleanText(text: string): string {
  return text
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The first word of a typed name, safe to repeat in a message, or undefined. Forms are public: people put adverts there. */
export function safeName(value: string | undefined): string | undefined {
  const [first = ""] = cleanText(value ?? "").split(" ");
  return first.length <= 30 && /^\p{L}[\p{L}\p{M}'’-]*$/u.test(first) ? first : undefined;
}

const COMMON_WORDS: Record<Language, ReadonlySet<string>> = {
  en: new Set(
    "the and is are you your we our i my need want for with to of in this that please hi hello how what can would have looking it do just me on at be there when where could much thanks yes".split(
      " ",
    ),
  ),
  es: new Set(
    "el la los las un una y es son usted su nosotros mi necesito quiero para con de en este esta que por favor hola como puede pueden quisiera tengo busco me llamo soy cuanto cuando donde gracias se del al lo buenos buenas dias tardes noches si".split(
      " ",
    ),
  ),
};

/** How many of the most common words of each language a text has. */
export function commonWordsIn(text: string): Record<Language, number> {
  const words = fold(text).match(/\p{L}+/gu) ?? [];
  const count = (language: Language): number => words.filter((word) => COMMON_WORDS[language].has(word)).length;
  return { en: count("en"), es: count("es") };
}

/** Counts common words of each language. Ties and texts without clues give `fallback`. */
export function detectLanguage(text: string, fallback: Language = "en"): Language {
  const { en: english, es } = commonWordsIn(text);
  const spanish = es + (/[¿¡ñ]/i.test(text) ? 2 : 0);
  if (spanish === english) return fallback;
  return spanish > english ? "es" : "en";
}
