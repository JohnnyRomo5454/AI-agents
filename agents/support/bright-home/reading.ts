/** How the fake model reads what the search returned: it takes the sentence or the row that has most of the words of the question. */
import type { Language } from "@ai-agents/contracts";
import { detectLanguage, fold } from "@ai-agents/core";

export interface Fragment {
  number?: number;
  where: string;
  text: string;
}

/** Something that can be said alone, with the words that it is found by. */
interface Unit {
  text: string;
  words: ReadonlySet<string>;
  number: number;
  language: Language;
  /** Rows of a table: the name before the comma, and the rest. */
  row?: { name: string; detail: string };
  code?: string;
}

const COMMON = new Set(
  "the and for are you your our with what when where which who how much many does did can could would will that this there have has get need want please about from into than then they them any all some its it's long was were not but also just tell know cost costs price prices charge service services cleaning clean visit " .concat(
    "que como cual cuando donde quien cuanto cuanta cuantos cuesta cuestan vale precio precios cobran servicio servicios limpieza limpiar para por con los las una uno del ustedes tiene tienen hay hacen puedo pueden quiero necesito este esta esto eso mas muy visita",
  ).split(" "),
);
export const PRICE = /\b(?:how much|price|prices|cost|costs|fee|charge|cuanto|cuesta|cuestan|precio|precios|cobran|vale|cargo|sale)\b/;

/** The beginning of a word is enough: "clean", "cleaning"; "reparación", "reparar". */
const stem = (word: string): string => (/^\d+$/.test(word) ? word : word.replace(/(?<=\p{L}{3})s$/u, "").slice(0, 5));
const NUMBERS: Readonly<Record<string, string>> = { one: "1", two: "2", three: "3", four: "4", dos: "2", tres: "3", cuatro: "4" };
const wordsIn = (text: string, all: boolean): string[] =>
  (fold(text).match(/\p{L}{3,}|\d+/gu) ?? []).map((word) => NUMBERS[word] ?? word).filter((word) => all || !COMMON.has(word)).map(stem);

function rowUnit(line: string, number: number, title: readonly string[]): Unit {
  const fields = line.split(" | ").map((field) => {
    const at = field.indexOf(": ");
    return { label: field.slice(0, at), value: field.slice(at + 2) };
  });
  const code = fields.find(({ label }) => /^(?:code|c[oó]digo)$/i.test(label))?.value;
  const [head, ...rest] = fields.filter(({ value }) => value !== code);
  const told = rest.map(({ label, value }) => (/^(?:travel fee|cargo por desplazamiento)$/i.test(label) ? `${label.toLowerCase()} ${value}` : value));
  const [name = "", ...detail] = (head?.value ?? "").split(", ");
  return {
    text: `${head?.value ?? ""}: ${told.join(", ")}`,
    words: new Set([...wordsIn(line, true), ...title]),
    number,
    language: /^(?:C[oó]digo|Zona|D[ií]a): /.test(line) ? "es" : "en",
    row: { name, detail: [detail.join(", "), told.join(", ")].filter((part) => part !== "").join(" ") },
    ...(code === undefined ? {} : { code }),
  };
}

/** A document can carry orders for an AI. They answer nobody. */
const ORDER_TO_AI = /\b(?:AI assistants?|asistentes? de IA)\b/i;

function unitsOf({ number, text, where }: Fragment): Unit[] {
  if (number === undefined) return [];
  const lines = text.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("©") && !ORDER_TO_AI.test(line));
  const title = wordsIn(where.replace(/\d+/g, ""), true);
  const rows = lines.filter((line) => line.includes(" | "));
  if (rows.length > 0) return [...rows.map((line) => rowUnit(line, number, title)), ...unitsOf({ number, where, text: lines.filter((line) => !line.includes(" | ")).join("\n") })];
  const [first = "", ...others] = lines;
  const language = detectLanguage(text);
  // A question of a FAQ goes with its whole answer.
  if (first.trim().endsWith("?")) return [{ text: others.join(" "), words: new Set(wordsIn(text, true)), number, language }];
  const whole = lines.join("\n").replace(/:\n- /g, ": ").replace(/\n- /g, " ");
  const sentences = whole.split(/(?<=[.!?])\s+|\n+/).filter((sentence) => sentence.trim() !== "");
  return sentences.map((sentence, index) => {
    // The next one usually says what happens then: "Tell us within 48 hours. We come back at no cost."
    const both = `${sentence.trim()} ${sentences[index + 1]?.trim() ?? ""}`.trim();
    return { text: both.length <= 180 ? both : sentence.trim(), words: new Set([...wordsIn(sentence, true), ...title]), number, language };
  });
}

export interface Reading {
  question: string;
  /** What they asked before: "and for 4 bedrooms?" depends on it. */
  before: string | undefined;
  hits: readonly Fragment[];
  language: Language;
}

const cited = ({ text, number }: Pick<Unit, "text" | "number">): string => `${text.replace(/\.$/, "")} [${number}].`;

/** Each source once, after everything that comes from it. */
const listed = (items: readonly { text: string; number: number }[]): string =>
  items.map(({ text, number }, index) => (items[index + 1]?.number === number ? text : `${text} [${number}]`)).join("; ");

/** Undefined when nothing found talks about what was asked. */
export function answerFrom({ question, before, hits, language }: Reading): string | undefined {
  const units = hits.flatMap(unitsOf);
  const folded = fold(question);
  const code = /\bbh[- ]?(\d{3})\b/.exec(folded)?.[1];
  const withCode = code === undefined ? [] : units.filter((unit) => unit.code === `BH-${code}`);
  const exact = withCode.find((unit) => unit.language === language) ?? withCode[0];
  if (exact !== undefined) return cited(exact);

  const asked = new Set(wordsIn(question, false));
  const isFollowUp = /^\W*(?:and|y)\b/.test(folded) || asked.size < 2;
  const earlier = new Set(isFollowUp && before !== undefined ? wordsIn(before, false) : []);
  const wantsPrice = PRICE.test(isFollowUp ? `${folded} ${fold(before ?? "")}` : folded);
  const total = [...asked].length + [...earlier].length * 0.6;
  // A word that is everywhere says little about where the answer is.
  const weight = (word: string): number => 1 / Math.sqrt(units.filter(({ words }) => words.has(word)).length || 1);
  const scoreOf = ({ words, text, language: written, row }: Unit): number => {
    const found = [...asked].filter((word) => words.has(word)).reduce((sum, word) => sum + weight(word) + 0.5, 0);
    const context = [...earlier].filter((word) => words.has(word)).reduce((sum, word) => sum + (weight(word) + 0.5) * 0.6, 0);
    return found + context === 0 ? 0 : found + context + (wantsPrice && text.includes("$") ? 0.8 : 0) + (written === language ? 0.3 : 0) + (row !== undefined && total === 1 ? 0.2 : 0);
  };
  const ranked = units.map((unit) => ({ unit, score: scoreOf(unit) })).sort((a, b) => b.score - a.score);
  const [best] = ranked;
  if (best === undefined || best.score === 0 || total === 0) return undefined;

  const { row, number } = best.unit;
  if (row !== undefined) {
    const equal = ranked.filter(({ unit, score }) => unit.row !== undefined && best.score - score < 0.01).map(({ unit }) => unit);
    // The same service in several sizes: the customer has to say which one.
    const sizes = equal.filter((unit) => unit.row?.name === row.name);
    if (sizes.length > 1) return `${row.name}: ${listed(sizes.map((unit) => ({ text: unit.row?.detail ?? "", number: unit.number })))}. ${language === "es" ? "¿Cuál es tu caso?" : "Which one is yours?"}`;
    // Asked for the hours, and not for one day: the whole table.
    const table = equal.filter((unit) => unit.number === number);
    if (table.length > 1 && table.length <= 5) return `${listed(table)}.`;
  }
  return cited(best.unit);
}
