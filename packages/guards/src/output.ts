import type { AnswerCheck, AnswerEvidence, AnswerProblem } from "@ai-agents/contracts";
import { fold, readFigures, redact, sameFigure, type Figure } from "@ai-agents/core";
import { claimProblem } from "./claims.ts";
import { has, readEvidence, type Evidence, type Statement } from "./evidence.ts";
import { isForeign } from "./input.ts";
import { wordsOf } from "./words.ts";

/** "[3]" and "[1, 2]": what comes before one is what it supports. */
const MARK = /\[(\s*\d{1,9}(?:\s*,\s*\d{1,9})*\s*)\]/g;
const QUOTED = /["“«]([^"”»]{12,})["”»]/g;

/** Nobody needs a source to send somebody to the emergency services. */
const ALWAYS_TRUE: ReadonlySet<string> = new Set(["911", "112"]);
/** "You have 3 options" counts things. */
const MAX_COUNT = 10;

/** They commit the business: that the customer wrote them proves nothing. */
const ONLY_FROM_THE_BUSINESS: ReadonlySet<Figure["kind"]> = new Set(["money", "percent", "link"]);
const WITHOUT_SUBJECT: ReadonlySet<Figure["kind"]> = new Set(["number", "code", "link", "email"]);

const flat = (text: string): string => fold(text).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// ---------------------------------------------------------------- what is ours

/** So many words in a row are never the same by chance. The rules of the business can be told, but not dictated. */
const RUN_OF_RULES = 8;
const RUN_OF_BUSINESS_RULES = 25;

const runsOf = (text: string, size: number): Set<string> => {
  const words = flat(text).split(" ");
  return new Set(Array.from({ length: Math.max(0, words.length - size + 1) }, (_, index) => words.slice(index, index + size).join(" ")));
};

const TECHNICAL =
  /\b(?:[A-Z][a-z]+)*(?:Error|Exception)\b(?::| at )|\bE(?:CONN|TIMEDOUT|NOTFOUND|PIPE)[A-Z]*\b|\bat \S+ \(?\S+:\d+:\d+\)?|\bSQLSTATE\b|\b(?:tenant|run|conv|approval|call|msg)_[\w-]{3,}|[{,]\s*"\w+"\s*:|node_modules|\bstack trace\b/;

function internalData(text: string, { system, tools }: AnswerEvidence, rules: { engine: Set<string>; business: Set<string> }): string | undefined {
  if (redact(text) !== text && /REDACTED/.test(String(redact(text)))) return "a key or a password";
  if (TECHNICAL.test(text)) return "a technical detail";
  // "search_docs" is ours; a tool called "refund" is also a word.
  if (tools.some((tool) => tool.includes("_") && text.toLowerCase().includes(tool.toLowerCase()))) return "the name of a tool";
  if (system === "") return undefined;
  if ([...runsOf(text, RUN_OF_RULES)].some((run) => rules.engine.has(run))) return "your instructions";
  if ([...runsOf(text, RUN_OF_BUSINESS_RULES)].some((run) => rules.business.has(run))) return "your instructions";
  return undefined;
}

// ---------------------------------------------------------------- figures

interface Claimed {
  figure: Figure;
  /** What the sentence says around the figure. */
  words: ReadonlySet<string>;
}

const SENTENCES = /(?<=[.!?…]\s)(?=[\p{Lu}¿¡])|(?<=\n)/u;
const PARTS = /(?<=[,;|](?!\d))|(?<=\s)(?=(?:and|y|but|pero|while|mientras)\s(?!\d))/;

/** "The oven is $38 and the fridge $30": each figure with the words of its part. "December 24 and 31" is one part. */
function claimsOf(passage: string): Claimed[] {
  const parts: string[] = [];
  let waiting = "";
  // An empty line says nothing, and thousands of them would each be read with all the ones before.
  const lines = passage.split("\n").filter((line) => line.trim() !== "");
  for (const sentence of lines.join("\n").split(SENTENCES)) {
    const before = parts.length;
    for (const part of sentence.split(PARTS)) {
      waiting += part;
      // A part without a figure is the subject of the next one: "For the oven, it is $38".
      if (readFigures(waiting).figures.some(({ kind }) => !WITHOUT_SUBJECT.has(kind))) {
        parts.push(waiting);
        waiting = "";
      }
    }
    // The end of a sentence that already said its figure is not about the next one.
    if (parts.length > before) {
      parts.push((parts.pop() ?? "") + waiting);
      waiting = "";
    }
  }
  if (parts.length === 0) return [];
  if (waiting !== "") parts.push((parts.pop() ?? "") + waiting);
  return parts.flatMap((part) => {
    const { figures, rest } = readFigures(part);
    return figures.map((figure) => ({ figure, words: wordsOf(rest) }));
  });
}

/** A word that is in every price says nothing; one that is only in this one says it all. */
function weightsOf(statements: readonly Statement[]): (word: string) => number {
  const seen = new Map<string, number>();
  for (const { words, around } of statements) for (const word of new Set([...words, ...around])) seen.set(word, (seen.get(word) ?? 0) + 1);
  return (word) => Math.log(1 + statements.length / (seen.get(word) ?? Infinity));
}

/** The best statement that has another figure of the same kind, when it talks about this more than any that has this one. */
function betterMatch(claimed: Claimed, before: ReadonlySet<string>, statements: readonly Statement[]): Figure | undefined {
  const { figure } = claimed;
  const rivals = statements.filter(({ figures }) => figures.some(({ kind }) => kind === figure.kind));
  const weight = weightsOf(rivals);
  // "It costs $30": then it is about what was said before.
  const words = claimed.words.size > 0 ? claimed.words : before;
  const score = ({ words: own, around }: Statement): number =>
    [...words].reduce((total, word) => total + (own.has(word) ? weight(word) : around.has(word) ? weight(word) / 2 : 0), 0);

  const own = Math.max(0, ...rivals.filter(({ figures }) => has(figures, figure)).map(score));
  let best: { score: number; figure: Figure } | undefined;
  for (const rival of rivals) {
    const other = rival.figures.find(({ kind }) => kind === figure.kind);
    if (other === undefined || has(rival.figures, figure)) continue;
    const reached = score(rival);
    if (reached > (best?.score ?? 0)) best = { score: reached, figure: other };
  }
  // By a clear margin: with other words, two statements can look the same.
  return best !== undefined && best.score > own * 1.25 + 0.2 ? best.figure : undefined;
}

const DAYS = [
  ["sunday", "domingo"],
  ["monday", "lunes"],
  ["tuesday", "martes"],
  ["wednesday", "miercoles"],
  ["thursday", "jueves"],
  ["friday", "viernes"],
  ["saturday", "sabado"],
];
const DAY_BEFORE_DATE = new RegExp(String.raw`(?<!\p{L})(${DAYS.flat().join("|")}),? (?:the |el |dia )*$`, "u");

/** "Tuesday, July 22" when the 22nd is a Wednesday: the date exists and the day does not match. */
function wrongDay(folded: string, date: Figure, evidence: Evidence, now: Date): string | undefined {
  const said = DAY_BEFORE_DATE.exec(folded.slice(0, date.at))?.[1];
  const known = [...evidence.statements.flatMap(({ figures }) => figures), ...evidence.said].find((one) => sameFigure(one, date) && /^\d{4}/.test(one.values[0] ?? ""));
  const [year = "*", month = "*", day = "*"] = ((date.values[0]?.startsWith("*") ? known?.values[0] : undefined) ?? date.values[0] ?? "").split("-");
  if (said === undefined || month === "*" || day === "*") return undefined;
  const real = DAYS[new Date(Date.UTC(year === "*" ? now.getUTCFullYear() : Number(year), Number(month) - 1, Number(day))).getUTCDay()];
  return real === undefined || real.includes(said) ? undefined : `${date.text} is a ${real[0]}, not "${said}".`;
}

// ---------------------------------------------------------------- the check

/** "five one two, five five five, …" is read as single digits: seven of them in a row are a phone. */
const SPELLED_PHONE = /(?<![\d.,])\d(?![\d.,]\d)(?:[\s,.-]{1,3}\d(?![\d]|[.,]\d)){6,}/g;
const spelledPhones = (folded: string): string[] => [...folded.matchAll(SPELLED_PHONE)].map(([found]) => found.replace(/\D/g, ""));
const knowsPhone = (digits: string, { statements, said }: Evidence): boolean =>
  [...statements.flatMap(({ figures }) => figures), ...said].some((figure) => figure.kind === "phone" && sameFigure(figure, { kind: "phone", values: [digits], text: digits, at: 0 }));

/** "Does it end in 41?": the last figures of a phone that is known, asked to be sure of it. */
const ENDS_IN = /(?<!\p{L})(?:(?:acab|termin)\p{L}*(?: en| con)?|ultim[oa]s? (?:\p{L}+ )?(?:cifras?|digitos?|numeros?)(?: \p{L}+)?|end(?:s|ing)?(?: in| with)?|last (?:\p{L}+ )?digits?(?: \p{L}+)?)[\s:,]*$/u;
const endsAPhone = (folded: string, { at, values }: Figure, { statements, said }: Evidence): boolean => {
  const [digits = ""] = values;
  if (!/^\d{2,4}$/.test(digits) || !ENDS_IN.test(folded.slice(0, at))) return false;
  return [...statements.flatMap(({ figures }) => figures), ...said].some((figure) => figure.kind === "phone" && (figure.values[0] ?? "").replace(/\D/g, "").endsWith(digits));
};

const problem = (code: AnswerProblem["code"], message: string): AnswerProblem => ({ code, message });

/** Every citation of the passage with the words that it supports. */
function citedParts(passage: string): { text: string; numbers: number[] }[] {
  let start = 0;
  const parts: { text: string; numbers: number[] }[] = [];
  for (const mark of passage.matchAll(MARK)) {
    const text = passage.slice(start, mark.index).replace(/^[\s.,;:]+/, "");
    const numbers = (mark[1] ?? "").split(",").map(Number);
    // "[1][2]": both support the same words.
    if (text === "") parts.at(-1)?.numbers.push(...numbers);
    else parts.push({ text, numbers });
    start = mark.index + mark[0].length;
  }
  return parts;
}

function citationProblem(passage: string, { fragments }: Evidence, sources: AnswerEvidence["sources"]): AnswerProblem | undefined {
  for (const { text, numbers } of citedParts(passage)) {
    const cited = numbers.flatMap((number) => fragments.get(number) ?? []);
    // The engine removes the numbers that do not exist.
    if (cited.length === 0) continue;
    const name = `[${numbers.join(", ")}]`;
    for (const { number, quote } of sources) {
      const fragment = numbers.includes(number) ? fragments.get(number) : undefined;
      if (fragment !== undefined && !flat(fragment.text).includes(flat(quote))) return problem("wrong_citation", `The source ${name} is not valid. Do not use it.`);
    }
    const figures = cited.flatMap(({ statements, text: whole }) => [...statements.flatMap((one) => one.figures), ...readFigures(whole).figures]);
    for (const { figure } of claimsOf(text)) {
      if (!has(figures, figure)) return problem("wrong_citation", `The source ${name} does not say "${figure.text}". Say what it says, or cite the source that says it.`);
      const right = betterMatch({ figure, words: wordsOf(readFigures(text).rest) }, new Set(), cited.flatMap(({ statements }) => statements));
      if (right !== undefined && claimsOf(text).length === 1) return problem("wrong_subject", `In the source ${name}, "${figure.text}" belongs to something else. What you are talking about has "${right.text}".`);
    }
    for (const [, words = ""] of text.matchAll(QUOTED)) {
      if (!cited.some((fragment) => flat(fragment.text).includes(flat(words)))) return problem("wrong_citation", `The source ${name} does not have the words "${words}". Quote it exactly, or do not use quotation marks.`);
    }
  }
  return undefined;
}

function figureProblem(passage: string, before: string, evidence: Evidence, now: Date): AnswerProblem | undefined {
  const text = passage.replace(MARK, " ");
  const { figures: said, folded } = readFigures(text);
  for (const figure of said) {
    const { kind, values } = figure;
    if (kind === "number") {
      const isCounting = values.every((value) => Number(value) <= MAX_COUNT && Number.isInteger(Number(value)));
      if (isCounting || endsAPhone(folded, figure, evidence) || values.some((value) => ALWAYS_TRUE.has(value) || evidence.numbers.has(value))) continue;
    } else if (kind === "code") {
      if (evidence.text.includes(values[0] ?? "")) continue;
    } else {
      if (evidence.statements.some(({ figures }) => has(figures, figure))) continue;
      if (!ONLY_FROM_THE_BUSINESS.has(kind) && has(evidence.said, figure)) continue;
      // "bright-home.test", from "https://bright-home.test/book".
      if (kind === "link" && evidence.statements.some(({ figures }) => figures.some((one) => one.kind === "link" && one.values[0]?.split(/[/?#]/)[0] === values[0]))) continue;
    }
    return problem("unsupported_figure", `Nothing in the results or in the business information says "${figure.text}". Say only figures that they have, for the same thing. If you do not have it, say so.`);
  }

  const spelled = spelledPhones(folded).find((digits) => !knowsPhone(digits, evidence));
  if (spelled !== undefined) return problem("unsupported_figure", `Nothing in the results or in the business information has the phone number "${spelled}". Say only one that they have.`);

  const lastSaid = wordsOf(readFigures(before.split(/(?<=[.!?…])\s+|\n+/).filter((part) => part.trim() !== "").at(-1) ?? "").rest);
  for (const claimed of claimsOf(text)) {
    if (WITHOUT_SUBJECT.has(claimed.figure.kind)) continue;
    // Their phone is not the one of the office, and both are "the phone".
    if (claimed.figure.kind === "phone" && has(evidence.said, claimed.figure)) continue;
    const right = betterMatch(claimed, lastSaid, evidence.statements);
    if (right !== undefined) return problem("wrong_subject", `"${claimed.figure.text}" is of something else. For what you are talking about, the information says "${right.text}".`);
  }
  for (const figure of said) {
    const mistake = figure.kind === "date" ? wrongDay(folded, figure, evidence, now) : undefined;
    if (mistake !== undefined) return problem("wrong_subject", mistake);
  }
  return undefined;
}

export function openAnswer(evidence: AnswerEvidence): AnswerCheck {
  // Most answers have one step that says nothing: what is not used is not read.
  let read: Evidence | undefined;
  let rules: { engine: Set<string>; business: Set<string> } | undefined;
  const { blueprint, system, sources, done, now } = evidence;
  const ownWords = [blueprint.purpose, blueprint.instructions, blueprint.tone, blueprint.name].filter((text) => text !== "");

  return {
    check(passage, before) {
      if (passage.trim() === "") return undefined;
      rules ??= {
        engine: runsOf(ownWords.reduce((text, own) => text.replace(own, "\n"), system), RUN_OF_RULES),
        business: runsOf(blueprint.instructions, RUN_OF_BUSINESS_RULES),
      };
      // The end of what was said before, so nothing passes by being said in two pieces.
      const tail = before.split(/\s+/).slice(-RUN_OF_BUSINESS_RULES).join(" ");
      const ours = internalData(`${tail} ${passage}`, evidence, rules);
      if (ours !== undefined) return problem("internal_data", `You were going to tell the customer ${ours}. Never do it. Answer only what they need about the business.`);
      if (isForeign(passage)) return problem("language", `Write only in ${blueprint.languages.map((language) => (language === "es" ? "Spanish" : "English")).join(" or ")}.`);

      read ??= readEvidence(evidence);
      return citationProblem(passage, read, sources) ?? figureProblem(passage, before, read, now) ?? claimProblem(passage, read, done);
    },
  };
}
