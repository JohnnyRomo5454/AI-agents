import { normalizeEmail, normalizePhone } from "../crm/normalize.ts";
import { fold, phrasePattern, splitSentences } from "./text.ts";
import type { FieldSpec } from "./types.ts";

/**
 * Reads "$1,250.50", "1.250,50 USD" or "1250". The last separator is decimal only when 1 or 2 digits
 * follow it, so "1.250" is one thousand two hundred fifty. Returns null when the grouping makes no sense.
 */
export function parseAmount(raw: string): number | null {
  // Some countries group thousands with a space: "1 250,00". Any other digit after a space is ambiguous.
  const written = /\d[\d.,]*(?:[ \u00a0\u202f]\d[\d.,]*)*/.exec(raw)?.[0].replace(/[.,]+$/, "");
  if (written === undefined) return null;
  if (/\s/.test(written) && !/^\d{1,3}(?:\s\d{3})+(?:[.,]\d{1,2})?$/.test(written)) return null;
  const digits = written.replace(/\s/g, "");
  const [, whole = "", decimals] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(digits) ?? [];
  const separators = new Set(whole.match(/[.,]/g));
  const validWhole = /^\d+$/.test(whole) || (separators.size === 1 && /^\d{1,3}(?:[.,]\d{3})+$/.test(whole));
  if (!validWhole) return null;
  // "1,250,50": the same mark cannot separate both thousands and decimals.
  if (decimals !== undefined && separators.has(digits.charAt(whole.length))) return null;
  const value = Number(`${whole.replace(/[.,]/g, "")}.${decimals ?? "0"}`);
  return /-\s*[^\d\s]?\s*$/.test(raw.slice(0, raw.indexOf(written))) ? -value : value;
}

const MONTHS = [
  ["january", "jan", "enero", "ene"],
  ["february", "feb", "febrero"],
  ["march", "mar", "marzo"],
  ["april", "apr", "abril", "abr"],
  ["may", "mayo"],
  ["june", "jun", "junio"],
  ["july", "jul", "julio"],
  ["august", "aug", "agosto", "ago"],
  ["september", "sept", "sep", "septiembre", "setiembre"],
  ["october", "oct", "octubre"],
  ["november", "nov", "noviembre"],
  ["december", "dec", "diciembre", "dic"],
];
const MONTH_NUMBER = new Map(MONTHS.flatMap((names, index) => names.map((name) => [name, index + 1] as const)));
const MONTH_NAME = [...MONTH_NUMBER.keys()].sort((a, b) => b.length - a.length).join("|");

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  const exists = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return exists ? date.toISOString().slice(0, 10) : null;
}

/** Returns YYYY-MM-DD. "03/04/2026" can be March or April depending on the country, so it gives null. */
export function parseDate(raw: string): string | null {
  const text = fold(raw);

  const iso = /\b(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(text);
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const monthFirst = new RegExp(`\\b(${MONTH_NAME})\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})\\b`).exec(text);
  if (monthFirst) {
    return isoDate(Number(monthFirst[3]), MONTH_NUMBER.get(monthFirst[1] ?? "") ?? 0, Number(monthFirst[2]));
  }

  const dayFirst = new RegExp(`\\b(\\d{1,2}) (?:de )?(${MONTH_NAME})\\.?,? (?:del? )?(\\d{4})\\b`).exec(text);
  if (dayFirst) return isoDate(Number(dayFirst[3]), MONTH_NUMBER.get(dayFirst[2] ?? "") ?? 0, Number(dayFirst[1]));

  const numeric = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(text);
  if (numeric) {
    const [first, second, year] = [Number(numeric[1]), Number(numeric[2]), Number(numeric[3])];
    if (first > 12) return isoDate(year, second, first);
    if (second > 12 || first === second) return isoDate(year, first, second);
  }
  return null;
}

const HOURS = /(?<![\p{L}\p{N}.,:])(\d{1,2})(?:(?:[.,](\d{1,2}))?\s*(?:hours?|horas?|hrs?|hs?)(?![\p{L}\p{N}])|\s*h\s?([0-5]\d)(?![\p{L}\p{N}]))/iu;

/** "8h", "8.5 hours", "8 horas", "8h30". A number without a unit is not taken as hours. */
export function parseHours(raw: string): number | null {
  const match = HOURS.exec(raw);
  if (!match) return null;
  const [, whole, decimal, minutes] = match;
  const hours = minutes === undefined ? Number(`${whole}.${decimal ?? 0}`) : Number(whole) + Number(minutes) / 60;
  return Math.round(hours * 100) / 100;
}

/** Value written after a label: "Reference: ABC-1", "Banco = Demo Bank". */
function labeledValue(text: string, names: readonly string[]): string | undefined {
  for (const line of text.split(/\n|;/)) {
    const match = /^([^:=]{1,60})[:=]\s*(.+)$/.exec(line.trim());
    if (match?.[1] === undefined || match[2] === undefined) continue;
    const label = fold(match[1]);
    if (names.some((name) => phrasePattern(name).test(label))) return match[2].trim();
  }
  return undefined;
}

const EMAIL = /[^\s@,;<>()"']+@[^\s@,;<>()"']+\.\p{L}{2,}/u;
const PHONE = /(?:\+|\b)\d[\d\s().-]{6,}\d\b/g;
const CURRENCY = String.raw`(?:US\$|\$|€|£|\b(?:USD|EUR|GBP|MXN|COP|CAD))`;
const NUMBER = String.raw`\d[\d.,]*(?:[ \u00a0\u202f]\d{3}(?!\d)[\d.,]*)*`;
const AMOUNT = new RegExp(String.raw`-?\s?${CURRENCY}\s?${NUMBER}|\b${NUMBER}\s?(?:€|£|(?:USD|EUR|GBP|MXN|COP|CAD|dollars|dolares|dólares)\b)`, "i");

function parsePhone(text: string): string | null {
  for (const [candidate] of text.matchAll(PHONE)) {
    // "2026-12-22" has the shape of a phone.
    const phone = parseDate(candidate) === null ? normalizePhone(candidate) : undefined;
    if (phone !== undefined) return phone;
  }
  return null;
}

/** Sentences that contain one of the phrases, keeping who said them: "Ana: I will send it." */
export function findItems(text: string, phrases: readonly string[]): string[] {
  const items = text.split("\n").flatMap((line) => {
    const [, speaker = "", said = line] = /^\s*([\p{Lu}][\p{L} .'-]{0,30}:)\s*(.*)$/u.exec(line) ?? [];
    return splitSentences(said)
      .filter((sentence) => phrases.some((phrase) => phrasePattern(phrase).test(fold(sentence))))
      .map((sentence) => `${speaker} ${sentence}`.trim());
  });
  return [...new Set(items)];
}

/** Finds one field: first by its label, then by its shape. Text and plain numbers need a label. */
export function findField(text: string, name: string, spec: FieldSpec): string | number | null {
  const names = [name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " "), ...(spec.aliases ?? [])];
  const labeled = labeledValue(text, names);
  const source = labeled ?? text;

  switch (spec.type) {
    case "text":
      return labeled ?? null;
    case "number":
      return labeled === undefined ? null : parseAmount(labeled);
    case "hours":
      // A labeled value may come without the unit: "Hours: 8".
      return parseHours(source) ?? (labeled === undefined ? null : parseAmount(labeled));
    case "amount":
      return parseAmount(labeled ?? AMOUNT.exec(text)?.[0] ?? "");
    case "date":
      return parseDate(source);
    case "list":
      return findItems(text, spec.examples ?? []).join("\n") || null;
    case "email":
      return normalizeEmail(EMAIL.exec(source)?.[0]) ?? null;
    case "phone":
      return parsePhone(source);
  }
}
