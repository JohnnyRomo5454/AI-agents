import type { AnswerEvidence } from "@ai-agents/contracts";
import { fold, readFigures, sameFigure, type Figure } from "@ai-agents/core";
import { givesOrders } from "./signals.ts";
import { wordsOf } from "./words.ts";

/** The smallest piece that says something: a sentence, a row of a table or an object of a result. */
export interface Statement {
  figures: readonly Figure[];
  /** What it talks about. */
  words: ReadonlySet<string>;
  /** What is around it: the title of the document, the heading, the object that contains it. */
  around: ReadonlySet<string>;
}

/** A fragment that the model can cite by its number. */
export interface Fragment {
  text: string;
  statements: readonly Statement[];
}

export interface Evidence {
  /** What supports a price or anything that commits the business. */
  statements: readonly Statement[];
  /** What the customer said: enough to repeat their own date or phone, never a price. */
  said: readonly Figure[];
  fragments: ReadonlyMap<number, Fragment>;
  /** Every plain number that appears anywhere. */
  numbers: ReadonlySet<string>;
  /** Everything that was said in the conversation and in the information, folded. */
  text: string;
  /** Only what comes from the business: its information, its documents and its systems. */
  supports: string;
  /** Only what the tools said about this customer, without the documents. */
  facts: string;
}

const MAX_DEPTH = 8;

const UNITS: readonly (readonly [RegExp, Figure["kind"], number])[] = [
  [/cents|centavos/, "money", 0.01],
  [/price|cost|total|amount|fee|deposit|balance|usd|eur|mxn|precio|costo|monto|importe|saldo|tarifa/, "money", 1],
  [/percent|pct|porcentaje/, "percent", 1],
  [/minutes?$|mins?$|minutos/, "duration", 1],
  [/hours?$|horas/, "duration", 60],
  [/days?$|dias/, "duration", 24 * 60],
  [/months?$|meses/, "months", 1],
  [/years?$|anos$/, "months", 12],
];
const WITHOUT_UNIT: readonly Figure["kind"][] = ["number", "money", "percent", "duration", "months"];

/** `{"priceUsd": 120}` says that it is money. `{"deep cleaning": 120}` does not say it, so it can be anything. */
function numberIn(key: string, value: number): Figure[] {
  const name = fold(key.replace(/(?<=\p{Ll})(?=\p{Lu})/gu, " "));
  const unit = UNITS.find(([names]) => names.test(name));
  const kinds = unit === undefined ? WITHOUT_UNIT : [unit[1]];
  const written = String(Math.round(value * (unit?.[2] ?? 1) * 100) / 100);
  return kinds.map((kind) => ({ kind, values: [written], text: String(value), at: 0 }));
}

const NUMERIC = /^-?\d+(?:\.\d+)?$/;
const spaced = (key: string): string => key.replace(/(?<=\p{Ll})(?=\p{Lu})|_/gu, " ");

const sentencesOf = (text: string): string[] =>
  text
    .split("\n")
    .flatMap((line) => (line.includes(" | ") ? [line] : line.split(/(?<=[.!?…])\s+(?=[\p{Lu}\d¿¡"“$€£-])/u)))
    .filter((sentence) => sentence.trim() !== "");

export function statementsIn(text: string, around: ReadonlySet<string> = new Set()): Statement[] {
  let heading = "";
  return sentencesOf(text).map((sentence) => {
    const { figures, rest } = readFigures(sentence);
    const statement = { figures, words: wordsOf(rest), around: new Set([...around, ...wordsOf(heading)]) };
    // "Oven cleaning" alone in a line, and its price in the next one.
    if (figures.length === 0 || sentence.trimEnd().endsWith(":")) heading = sentence;
    return statement;
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

class Reader {
  readonly statements: Statement[] = [];
  readonly fragments = new Map<number, Fragment>();
  readonly texts: string[] = [];
  readonly facts: string[] = [];

  /** `isFact`: it comes from a system of the business and not from a document. */
  addText(text: string, isFact: boolean, around?: ReadonlySet<string>): void {
    if (givesOrders(text)) return;
    this.statements.push(...statementsIn(text, around));
    this.texts.push(text);
    if (isFact) this.facts.push(text);
  }

  addResult(content: string): void {
    let value: unknown;
    try {
      value = JSON.parse(content);
    } catch {
      // Plain text, or a result that arrived cut.
      this.addText(content.replaceAll("\\n", "\n").replaceAll('\\"', '"'), true);
      return;
    }
    if (typeof value === "string") this.addText(value, true);
    else this.#walk(value, "", new Set(), 0);
  }

  #walk(value: unknown, key: string, around: ReadonlySet<string>, depth: number): void {
    if (depth > MAX_DEPTH || value === null || value === undefined) return;
    if (Array.isArray(value)) {
      for (const item of value) this.#walk(item, key, around, depth + 1);
      return;
    }
    if (!isRecord(value)) {
      this.#addRow([[key, value]], around);
      return;
    }
    // A fragment that a newer document corrects.
    if (typeof value.outdated === "string") return;
    if (typeof value.number === "number" && typeof value.text === "string") {
      this.#addFragment(value.number, value.text, value);
      return;
    }
    const entries = Object.entries(value);
    const plain = entries.filter(([, item]) => typeof item !== "object");
    this.#addRow(plain, around);
    const inside = new Set([...around, ...plain.flatMap(([, item]) => (typeof item === "string" ? [...wordsOf(readFigures(item).rest)] : []))]);
    for (const [name, item] of entries) if (typeof item === "object") this.#walk(item, name, inside, depth + 1);
  }

  #addRow(entries: readonly (readonly [string, unknown])[], around: ReadonlySet<string>): void {
    const figures: Figure[] = [];
    const words = new Set<string>();
    const written: string[] = [];
    for (const [key, value] of entries) {
      if (typeof value === "string" && (value.includes("\n") || value.length > 300)) {
        this.addText(value, true, around);
        continue;
      }
      if (typeof value === "string" && givesOrders(value)) continue;
      for (const word of wordsOf(fold(spaced(key)))) words.add(word);
      if (typeof value === "number") figures.push(...numberIn(key, value));
      else if (typeof value === "string") {
        const read = readFigures(value);
        figures.push(...(NUMERIC.test(value) ? numberIn(key, Number(value)) : read.figures));
        for (const word of wordsOf(read.rest)) words.add(word);
      }
      written.push(`${spaced(key)}: ${String(value)}`);
    }
    if (written.length === 0) return;
    this.statements.push({ figures, words, around });
    this.texts.push(written.join(" | "));
    this.facts.push(written.join(" | "));
  }

  #addFragment(number: number, text: string, { title, where }: Record<string, unknown>): void {
    if (givesOrders(text)) {
      // It stays without a text, so citing it is a mistake: its quote alone can look innocent.
      this.fragments.set(number, { text: "", statements: [] });
      return;
    }
    const around = wordsOf(fold([title, where].filter((part) => typeof part === "string").join(" ")));
    this.fragments.set(number, { text, statements: statementsIn(text, around) });
    this.addText(text, false, around);
  }
}

/** Also the ones that are part of a date, a code or a phone, and the ones in words. */
const numbersIn = (text: string): string[] =>
  [...(text.match(/\d+(?:[.,]\d+)*/g) ?? []).map((found) => readFigures(found)), readFigures(text)].flatMap(({ figures }) => figures.flatMap(({ values }) => values));

const dayAfter = (day: Date, days: number): string => new Date(day.getTime() + days * 24 * 60 * 60_000).toISOString().slice(0, 10);

export function readEvidence({ blueprint, results, sources, customerMessages, now }: AnswerEvidence): Evidence {
  const reader = new Reader();
  const { purpose, instructions, handoff, greeting, name } = blueprint;
  for (const text of [name, purpose, instructions, ...Object.values(handoff.message), ...Object.values(greeting)]) reader.addText(text, false);
  for (const { ok, content } of results) if (ok) reader.addResult(content);
  // A tool can give a source without its whole text.
  for (const { number, quote, title } of sources) {
    if (reader.fragments.has(number)) continue;
    reader.fragments.set(number, { text: quote, statements: statementsIn(quote, wordsOf(fold(title))) });
    reader.addText(quote, false);
  }
  const calendar = readFigures(`${dayAfter(now, 0)} ${dayAfter(now, 1)}`).figures;
  const text = fold(reader.texts.join("\n"));
  const said = customerMessages.flatMap((message) => readFigures(message).figures);
  const everything = [text, ...customerMessages.map(fold)].join(" ");
  return {
    statements: reader.statements,
    said: [...said, ...calendar],
    fragments: reader.fragments,
    numbers: new Set([...numbersIn(everything), ...said.flatMap(({ values }) => values)]),
    text: everything,
    supports: text,
    facts: fold(reader.facts.join("\n")),
  };
}

export const has = (figures: readonly Figure[], wanted: Figure): boolean => figures.some((one) => sameFigure(one, wanted));
