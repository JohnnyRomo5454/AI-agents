import { readFigures, sameFigure, type Figure } from "@ai-agents/core";
import { askedWords, indexedWords } from "./words.ts";

/** A sentence or a row: the smallest piece that says something, and what a citation quotes. */

const MAX_QUOTE_CHARS = 300;

/** Without the endings that change with number and gender, so "cleanings" is "cleaning". Rough, and only to compare. */
const stem = (word: string): string => (/\d/.test(word) ? word : word.replace(/(?:es|s)$/, "").slice(0, 6));
const stemsOf = (text: string): Set<string> => new Set(askedWords(text).map(stem));

/** "You choose:" says nothing without its list, so they go together. */
const withItsList = (text: string): string => text.replace(/:\n+- (?:.+(?:\n+- )?)+/g, (list) => list.replace(/\n+- /g, " - "));

export function statementsOf(text: string): string[] {
  const all = withItsList(text)
    .split("\n")
    .flatMap((line) => (line.includes(" | ") ? [line] : line.split(/(?<=[.!?…])\s+(?=[\p{Lu}\d¿¡"“-])/u)))
    .filter((statement) => statement.trim() !== "");
  // The question of a FAQ looks the most like what was asked, and it is not the answer.
  const said = all.filter((statement) => !statement.trimEnd().endsWith("?"));
  return said.length > 0 ? said : all;
}

/** The statement that has most of the words of the question. The first one, when none has more than the others. */
export function bestStatement(text: string, words: readonly { word: string; weight: number }[]): string {
  const wanted = new Map(words.map(({ word, weight }) => [stem(word), weight]));
  let best = { statement: "", score: -1 };
  for (const statement of statementsOf(text)) {
    const has = new Set(indexedWords(statement).split(" ").map(stem));
    const score = [...has].reduce((total, word) => total + (wanted.get(word) ?? 0), 0);
    if (score > best.score) best = { statement, score };
  }
  return best.statement;
}

/** Exact words of the document, cut at a word when they are too long. */
export function quoteOf(statement: string): string {
  const text = statement.replace(/^- /, "").trim();
  if (text.length <= MAX_QUOTE_CHARS) return text;
  const space = text.lastIndexOf(" ", MAX_QUOTE_CHARS);
  return text.slice(0, space > 0 ? space : MAX_QUOTE_CHARS);
}

const MIN_OVERLAP = 0.75;
/** Not compared: a code or a plain number says of what the statement speaks, and a link says nothing of its content. */
const WITHOUT_VALUE: ReadonlySet<Figure["kind"]> = new Set(["code", "number", "link", "email"]);

/** Of what a statement speaks, without its figures and without the titles of its table, that are in every row. */
function subjectOf(statement: string): Omit<Claim, "figures"> {
  const values = statement.includes(" | ") ? statement.replace(/(^| \| )[^:|]+: /g, "$1") : statement;
  const all = [...stemsOf(readFigures(values).rest)];
  return { words: new Set(all.filter((word) => !/\d/.test(word))), ids: new Set(all.filter((word) => /\d/.test(word))) };
}

const isWithin = <T>(small: ReadonlySet<T>, big: ReadonlySet<T>): boolean => [...small].every((one) => big.has(one));

/** What is compared of a statement. Prepared once, because each one is compared with many. */
export interface Claim {
  figures: Figure[];
  words: Set<string>;
  ids: Set<string>;
}

export const claimOf = (statement: string): Claim => ({
  figures: readFigures(statement).figures.filter(({ kind }) => !WITHOUT_VALUE.has(kind)),
  ...subjectOf(statement),
});

/**
 * Whether two statements talk about the same thing with different figures. It compares words, so it only
 * recognizes the same language, and nothing that has no figures: "we work on Sundays" and "never on Sundays" pass.
 */
export function contradicts(a: Claim, b: Claim): boolean {
  const isSaidByBoth = (kind: Figure["kind"]): boolean => a.figures.some((one) => one.kind === kind && b.figures.some((other) => sameFigure(one, other)));
  const differs = a.figures.some(({ kind }) => b.figures.some((other) => other.kind === kind) && !isSaidByBoth(kind));
  // "BH-102, 3 bedrooms" and "BH-103, 4 bedrooms" are two services, although all the other words are the same.
  if (!differs || (!isWithin(a.ids, b.ids) && !isWithin(b.ids, a.ids))) return false;
  const smallest = Math.min(a.words.size, b.words.size);
  const common = [...a.words].filter((word) => b.words.has(word)).length;
  // One word in common says little, unless it is all they say.
  const isEnough = common >= 2 || (common === 1 && a.words.size === b.words.size);
  return isEnough && common / smallest >= MIN_OVERLAP;
}
