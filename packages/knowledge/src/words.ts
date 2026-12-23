import { fold } from "@ai-agents/core";

/** What the full text search reads. The same for documents and questions, or they would never meet. */

/** "BH-204", "bh 204" and "BH204" are the same code. */
const CODE = /(?<![\p{L}\p{N}])(\p{L}{1,6})([-_/.\s]?)(\d{2,}\p{L}{0,2})(?![\p{L}\p{N}])/gu;
const WORD = /\d+(?:[.,]\d+)+|[\p{L}\p{N}]+/gu;

/** "1,200" and "1.200" are 1200; "12.50" keeps its decimals. */
const plainNumber = (word: string): string => (/^\d/.test(word) ? word.replace(/[.,](?=\d{3}(?!\d))/g, "").replace(",", ".") : word);

/** "Three bedrooms" is in the documents as "3 bedrooms". Not "one", which is also "a" and "somebody". */
const NUMBERS = new Map(
  ["two three four five six seven eight nine ten", "dos tres cuatro cinco seis siete ocho nueve diez"].flatMap((names) => names.split(" ").map((name, index) => [name, String(index + 2)] as const)),
);

const wordsIn = (text: string): string[] => (text.match(WORD) ?? []).map((word) => NUMBERS.get(word) ?? plainNumber(word));

/** Each code is written whole and in parts, because nobody knows how it will be asked. */
export function indexedWords(text: string): string {
  const folded = fold(text);
  const codes = [...folded.matchAll(CODE)].flatMap(([, letters = "", , digits = ""]) => [`${letters}${digits}`, letters, digits]);
  return [...wordsIn(folded), ...codes].join(" ");
}

/** They are in every question and say nothing about its subject. */
const EMPTY = new Set(
  (
    "a an and any are as at be been but by can could did do does doing for from get give had has have having he her here hi hello him his how i if in into is it its just know let like " +
    "many may me might more most much must my need no not of off offer on one only or our out over please provide say she should so some someone still such tell than thank thanks that the their them " +
    "then there these they thing things this those to too up us use very want was we were what when where which while who whom why will with would yes you your yours " +
    "al algo alguien algun alguna algunas algunos alli aqui asi aun aunque cada como con cual cuales cualquier cuando cuanta cuantas cuanto cuantos de decir decirme del desde donde dos e el ella ellas ellos en " +
    "entonces entre era eran es esa esas ese eso esos esta estan estas este esto estos favor fue gracias ha hace hacen hacer han has hasta hay hola la las le les lo los mas me mi mis muy necesito ni nos nosotros " +
    "o ofrecen os otra otro para pero poco por porque pueda puede pueden puedes puedo pues que quien quienes quiero quisiera saber se sea ser si sin sobre solo son su sus tal tambien tan tanto te tengo ti tiene tienen tienes " +
    "todo todos tu tus u un una unas uno unos ustedes va van y ya yo"
  ).split(" "),
);

/** The words of a question that say what it is about. A code that was written together stays whole. */
export function askedWords(question: string): string[] {
  const text = fold(question).replace(CODE, (whole, letters: string, joint: string, digits: string) => (joint.trim() === "" && joint !== "" ? whole : `${letters}${digits}`));
  return [...new Set(wordsIn(text).filter((word) => !EMPTY.has(word) && (word.length > 1 || /\d/.test(word))))];
}

/** Two questions with the same topic ask about the same: the words that matter, in any order and number. */
export function topicOf(question: string): string {
  // "swimming" and "swim", "gutters" and "gutter". Rough on purpose: it only groups, nobody reads it.
  const stem = (word: string): string =>
    word
      .replace(/(?<=\p{L}{3})ing$/u, "")
      .replace(/(?<=\p{L}{3})(?<!s)s$/u, "")
      .replace(/(?<=\p{L}{2})([bdgmnprt])\1$/u, "$1");
  const words = [...new Set(askedWords(question).map(stem))].sort();
  return words.length === 0 ? fold(question).trim().slice(0, 200) : words.join(" ").slice(0, 200);
}
