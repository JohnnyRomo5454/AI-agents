/*
 * The model copies each value as it is written. Turning it into a number or a date is done here, so
 * "1.234,56" and "03/04/2026" are read by the same rules every time, and a doubt is a doubt.
 */
import { fold } from "@ai-agents/core";

export type NumberFormat = "." | ",";
export type DateOrder = "dmy" | "mdy";

/** Spaces do not count: a PDF splits and joins them as it likes. */
export const flat = (text: string): string => fold(text.normalize("NFKC")).replace(/\s+/g, " ").trim();

const isWord = /[\p{L}\p{N}]/u;
const isDigit = /\d/;

/** Whether `part` is in `whole` as something complete: "12" is not in "Total 12.50" nor "tax" in "taxi". */
export function contains(whole: string, part: string): boolean {
  const haystack = flat(whole);
  const needle = flat(part);
  if (needle === "") return false;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    const end = at + needle.length;
    const first = needle[0] ?? "";
    const last = needle.at(-1) ?? "";
    const before = haystack[at - 1] ?? "";
    const after = haystack[end] ?? "";
    const cutsBefore = (isWord.test(first) && isWord.test(before)) || (isDigit.test(first) && /[.,]/.test(before) && isDigit.test(haystack[at - 2] ?? "")) || (isDigit.test(first) && before === "-");
    const cutsAfter = (isWord.test(last) && isWord.test(after)) || (isDigit.test(last) && /[.,]/.test(after) && isDigit.test(haystack[end + 1] ?? ""));
    if (!cutsBefore && !cutsAfter) return true;
  }
  return false;
}

const SIGN_OF_MONEY = String.raw`(?:(?:us|mx|ca|au)?\$|[€£¥]|usd|eur|mxn|gbp)`;
/** "-$54", "$ -54", "(54", "54-" and "54 CR": the ways in which paper says that a number is negative. */
const MINUS_BEFORE = new RegExp(String.raw`[-−–—]\s?(?:${SIGN_OF_MONEY}\s?)?$`, "u");
const OPEN_BEFORE = new RegExp(String.raw`\(\s?(?:${SIGN_OF_MONEY}\s?)?$`, "u");
const CLOSE_AFTER = new RegExp(String.raw`^\s?(?:${SIGN_OF_MONEY}\s?)?\)`, "u");
const MINUS_AFTER = /^\s?(?:[-−](?![\p{L}\p{N}])|cr(?!\p{L}))/u;

/** Whether every time that `part`, a number without sign, is in `whole` something around it makes it negative. */
export function isNegated(whole: string, part: string): boolean {
  const haystack = flat(whole);
  const needle = flat(part);
  if (needle === "") return false;
  let found = false;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    const before = haystack.slice(0, at);
    const after = haystack.slice(at + needle.length);
    // A part of a longer number is another number.
    if (/\d[.,]?$/.test(before) || /^[.,]?\d/.test(after)) continue;
    if (!MINUS_BEFORE.test(before) && !(OPEN_BEFORE.test(before) && CLOSE_AFTER.test(after)) && !MINUS_AFTER.test(after)) return false;
    found = true;
  }
  return found;
}

/** The decimal separator that the other numbers of the document show. Undefined: they show none, or both. */
export function numberFormat(texts: readonly string[]): NumberFormat | undefined {
  const found = new Set<NumberFormat>();
  for (const [token] of texts.join("\n").matchAll(/(?<![\p{L}\d.,/-])\d{1,3}(?:[.,]?\d{3})*[.,]\d{1,2}(?![\d/-]|[.,]\d)/gu)) {
    found.add(token.at(-3) === "," || token.at(-2) === "," ? "," : ".");
  }
  return found.size === 1 ? [...found][0] : undefined;
}

const SYMBOLS = /(?:us|mx|ca|au)?\$|[€£¥]|(?<![a-z])(?:usd|eur|mxn|gbp|cad|aud|chf|jpy|cop|ars|clp|pen|brl|mn|m\.n\.)(?![a-z])/g;

/** Undefined when it is not a number, or when it can be two different ones. */
export function parseNumber(raw: string, format?: NumberFormat): number | undefined {
  let text = fold(raw).replace(SYMBOLS, "").replace(/[\s\u00a0']/g, "").replace(/−/g, "-").replace(/%$/, "");
  const isNegative = /^\(.*\)$/.test(text) || text.startsWith("-") || text.endsWith("-");
  text = text.replace(/^\((.*)\)$/, "$1").replace(/^[-+]|-$/g, "");
  if (!/^\d(?:[\d.,]*\d)?$/.test(text)) return undefined;

  const separators = [...text.matchAll(/[.,]/g)];
  const last = separators.at(-1);
  let decimal = "";
  if (last !== undefined) {
    const kinds = new Set(separators.map(([sign]) => sign));
    const after = text.length - last.index - 1;
    if (kinds.size === 2) decimal = last[0];
    else if (separators.length === 1 && after !== 3) decimal = last[0];
    else if (separators.length === 1) {
      // "1,234" is a thousand in one country and one and a bit in another. Only "0,125" is clear.
      if (text.startsWith("0")) decimal = last[0];
      else if (format === undefined) return undefined;
      else decimal = format === last[0] ? last[0] : "";
    }
  }
  const [whole = "", fraction = "", ...more] = decimal === "" ? [text] : text.split(decimal);
  if (more.length > 0 || !/^(?:\d+|\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*)$/.test(whole)) return undefined;
  const value = Number(`${whole.replace(/[.,]/g, "")}.${fraction || "0"}`);
  return Number.isFinite(value) ? (isNegative && value !== 0 ? -value : value) : undefined;
}

const MONTHS: Record<string, number> = Object.fromEntries(
  [
    "january february march april may june july august september october november december",
    "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre",
    "jan feb mar apr may jun jul aug sep oct nov dec",
    "ene feb mar abr may jun jul ago sep oct nov dic",
  ].flatMap((list) => list.split(" ").map((name, index) => [name, index + 1])),
);
MONTHS.setiembre = 9;
MONTHS.sept = 9;

function isoDate(year: number, month: number, day: number): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day));
  const isReal = year >= 1900 && year <= 2200 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return isReal ? date.toISOString().slice(0, 10) : undefined;
}

export type DateReading = { date: string } | { either: [string, string] } | undefined;

const NUMERIC = /(?<![\d/.-])(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?![\d/.-])/g;

export function parseDate(raw: string, order?: DateOrder): DateReading {
  const text = fold(raw).replace(/[,]/g, " ").replace(/\s+/g, " ").trim().replace(/\.$/, "");
  const one = (date: string | undefined): DateReading => (date === undefined ? undefined : { date });

  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso !== null) return one(isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3])));

  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)?[ -](?:de |of )?([a-z]+)\.?[ -](?:de |del )?(\d{4})$/.exec(text);
  if (dayFirst !== null) return one(isoDate(Number(dayFirst[3]), MONTHS[dayFirst[2] ?? ""] ?? 0, Number(dayFirst[1])));
  const monthFirst = /^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)? (\d{4})$/.exec(text);
  if (monthFirst !== null) return one(isoDate(Number(monthFirst[3]), MONTHS[monthFirst[1] ?? ""] ?? 0, Number(monthFirst[2])));

  const numeric = new RegExp(`^${NUMERIC.source}$`).exec(text);
  if (numeric === null) return undefined;
  const [a, b, written] = [Number(numeric[1]), Number(numeric[3]), Number(numeric[4])];
  const year = written < 100 ? 2000 + written : written;
  const dmy = isoDate(year, b, a);
  const mdy = isoDate(year, a, b);
  if (dmy !== undefined && mdy !== undefined && dmy !== mdy) return order === undefined ? { either: [dmy, mdy] } : { date: order === "dmy" ? dmy : mdy };
  return one(dmy ?? mdy);
}

/** What the other dates of the document show: a 25 can only be a day. */
export function dateOrder(texts: readonly string[]): DateOrder | undefined {
  const found = new Set<DateOrder>();
  for (const [, a, , b] of texts.join("\n").matchAll(NUMERIC)) {
    if (Number(a) > 12 && Number(b) <= 12) found.add("dmy");
    if (Number(b) > 12 && Number(a) <= 12) found.add("mdy");
  }
  return found.size === 1 ? [...found][0] : undefined;
}

const CODES = ["USD", "EUR", "MXN", "GBP", "CAD", "AUD", "CHF", "JPY", "COP", "ARS", "CLP", "PEN", "BRL"];

/** "$" is the money of a dozen countries: only the business knows which one is its own. */
export function parseCurrency(raw: string, fallback?: string): string | undefined {
  const text = fold(raw);
  const code = CODES.find((one) => new RegExp(`(?<![a-z])${one.toLowerCase()}(?![a-z])`).test(text));
  if (code !== undefined) return code;
  if (text.includes("€") || /(?<![a-z])euros?(?![a-z])/.test(text)) return "EUR";
  if (text.includes("£")) return "GBP";
  if (text.includes("us$")) return "USD";
  if (text.includes("mx$") || /(?<![a-z])(?:m\.n\.|pesos mexicanos)/.test(text)) return "MXN";
  return text.includes("$") ? fallback : undefined;
}

/** Every currency that a text names. A bare "$" names none. */
export function currenciesIn(text: string): string[] {
  const found = new Set(CODES.filter((code) => new RegExp(`(?<![A-Za-z])${code}(?![A-Za-z])`).test(text) && code !== "PEN"));
  if (text.includes("€")) found.add("EUR");
  if (text.includes("£")) found.add("GBP");
  return [...found];
}

export function parseCheckbox(raw: string): boolean | undefined {
  const text = fold(raw).replace(/\s+/g, "");
  if (/^(?:\[[x✓✔]\]|\([x✓✔]\)|[☒☑✓✔■]|x|yes|si)$/.test(text)) return true;
  if (/^(?:\[\]|\(\)|[☐□]|no)$/.test(text)) return false;
  return undefined;
}

/** For a clause such as "This agreement renews automatically". */
export function parseYesNo(raw: string): boolean | undefined {
  const box = parseCheckbox(raw);
  if (box !== undefined) return box;
  const text = fold(raw);
  if (/(?:not|no|never|sin) (?:be |se )?(?:automatically |automatica ?mente )?(?:renew|renov|renuev|automatic)|(?:renew|renov|renuev)\w* (?:only|solo) /.test(text)) return false;
  if (/automatic\w* renew|renews? automatically|renewed automatically|auto-?renew|renovacion automatica|(?:renueva|renovara|prorroga|prorrogara)(?:n)? automaticamente|automaticamente se (?:renueva|renovara|prorroga)/.test(text)) return true;
  return undefined;
}
