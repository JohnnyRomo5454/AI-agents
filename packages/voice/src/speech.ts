/** How things are said aloud. A written "$1,200" or "07/21" is read in strange ways, so numbers leave here in words. */
import type { Language } from "@ai-agents/contracts";
import { findPhones, weekdayOf, type LocalDate, type LocalMoment, type LocalTime } from "@ai-agents/core";

// ---------------------------------------------------------------- numbers

const SMALL: Record<Language, readonly string[]> = {
  en: "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" "),
  es: "cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte veintiuno veintidós veintitrés veinticuatro veinticinco veintiséis veintisiete veintiocho veintinueve".split(" "),
};
const TENS: Record<Language, readonly string[]> = {
  en: ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"],
  es: ["", "", "veinte", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"],
};
const HUNDREDS_ES = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];

function under1000(value: number, language: Language): string {
  const small = SMALL[language][value];
  if (small !== undefined) return small;
  if (value === 100) return language === "es" ? "cien" : "one hundred";
  if (value > 100) {
    const hundreds = language === "es" ? HUNDREDS_ES[Math.floor(value / 100)] : `${SMALL.en[Math.floor(value / 100)] ?? ""} hundred`;
    return [hundreds, ...(value % 100 === 0 ? [] : [under1000(value % 100, language)])].join(" ");
  }
  const tens = TENS[language][Math.floor(value / 10)] ?? "";
  return value % 10 === 0 ? tens : `${tens}${language === "es" ? " y " : "-"}${SMALL[language][value % 10] ?? ""}`;
}

/** "Veintiuno" and "uno" lose the end before a noun: "veintiún dólares". */
const beforeNoun = (words: string): string => words.replace(/veintiuno$/, "veintiún").replace(/uno$/, "un");

/** Whole numbers below a million, and up to two decimals. Beyond that, digit by digit. */
export function sayNumber(value: number, language: Language): string {
  if (!Number.isFinite(value) || value < 0 || value >= 1_000_000) return sayDigits(String(value), language);
  const [whole, decimals] = [Math.floor(value), Math.round((value % 1) * 100)];
  const thousands = Math.floor(whole / 1000);
  const rest = whole % 1000;
  const head = thousands === 0 ? [] : [thousands === 1 && language === "es" ? "mil" : `${beforeNoun(under1000(thousands, language))} ${language === "es" ? "mil" : "thousand"}`];
  const words = [...head, ...(rest === 0 && thousands > 0 ? [] : [under1000(rest, language)])].join(" ");
  if (decimals === 0) return words;
  const digits = String(decimals).padStart(2, "0").replace(/0$/, "");
  return `${words} ${language === "es" ? "punto" : "point"} ${sayDigits(digits, language, " ")}`;
}

/** One by one: "four eight one". Nobody mistakes fifteen for fifty this way. */
export const sayDigits = (text: string, language: Language, between = " "): string => (text.match(/\d/g) ?? []).map((digit) => SMALL[language][Number(digit)]).join(between);

// ---------------------------------------------------------------- dates and times

const WEEKDAYS: Record<Language, readonly string[]> = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  es: ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"],
};
const MONTHS: Record<Language, readonly string[]> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  es: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
};
const ORDINALS = "zeroth first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth".split(" ");

function ordinal(day: number): string {
  const small = ORDINALS[day];
  if (small !== undefined) return small;
  if (day === 30) return "thirtieth";
  return `${TENS.en[Math.floor(day / 10)] ?? ""}-${ORDINALS[day % 10] ?? ""}`;
}

const partsOf = (date: LocalDate): { year: number; month: number; day: number } => {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  return { year, month, day };
};

/** Always with the day of the week: whoever hears it notices a mistake. The year only when it is not the one of `today`. */
export function sayDate(date: LocalDate, language: Language, today?: LocalDate): string {
  const { year, month, day } = partsOf(date);
  const weekday = WEEKDAYS[language][weekdayOf(date)] ?? "";
  const name = MONTHS[language][month - 1] ?? "";
  const isOther = today !== undefined && partsOf(today).year !== year;
  if (language === "es") return `${weekday} ${day === 1 ? "primero" : sayNumber(day, "es")} de ${name}${isOther ? ` de ${sayNumber(year, "es")}` : ""}`;
  return `${weekday}, ${name} ${ordinal(day)}${isOther ? `, ${sayYear(year)}` : ""}`;
}

const sayYear = (year: number): string => (year % 100 < 10 ? sayNumber(year, "en") : `${sayNumber(Math.floor(year / 100), "en")} ${sayNumber(year % 100, "en")}`);

function partOfDay(hour: number, language: Language): string {
  if (language === "es") return hour < 12 ? "de la mañana" : hour < 20 ? "de la tarde" : "de la noche";
  return hour < 12 ? "in the morning" : hour < 18 ? "in the afternoon" : hour < 21 ? "in the evening" : "at night";
}

/** "three thirty in the afternoon", "tres y media de la tarde". Never without saying which half of the day. */
export function sayTime(time: LocalTime, language: Language): string {
  const hour = Number(time.slice(0, 2)) % 24;
  const minute = Number(time.slice(3));
  if (minute === 0 && hour % 12 === 0) return language === "es" ? (hour === 0 ? "doce de la noche" : "doce del mediodía") : hour === 0 ? "midnight" : "noon";
  const shown = hour % 12 === 0 ? 12 : hour % 12;
  const part = partOfDay(hour, language);
  if (language === "en") {
    const minutes = minute === 0 ? "" : minute < 10 ? ` oh ${sayNumber(minute, "en")}` : ` ${sayNumber(minute, "en")}`;
    return `${sayNumber(shown, "en")}${minutes} ${part}`;
  }
  const minutes = minute === 0 ? "" : minute === 15 ? " y cuarto" : minute === 30 ? " y media" : ` y ${sayNumber(minute, "es")}`;
  return `${shown === 1 ? "una" : sayNumber(shown, "es")}${minutes} ${part}`;
}

/** "a las tres", "a la una"; "at three". */
export const atTime = (time: LocalTime, language: Language): string => {
  const said = sayTime(time, language);
  if (language === "en") return `at ${said}`;
  return `${said.startsWith("una") ? "a la" : "a las"} ${said}`;
};

export const sayMoment = ({ date, time }: LocalMoment, language: Language, today?: LocalDate): string => `${sayDate(date, language, today)}${language === "en" ? "," : ""} ${atTime(time, language)}`;

const joined = (parts: readonly string[], language: Language): string =>
  parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")}${parts.length > 2 && language === "en" ? "," : ""} ${language === "es" ? "o" : "or"} ${parts.at(-1) ?? ""}`;

/** Nobody remembers a longer list that they only hear. */
export const MAX_OPTIONS = 3;

/** "Tuesday, July twenty-first, at nine in the morning or at two in the afternoon". Each day is said once, and never more than three times. */
export function sayOptions(moments: readonly LocalMoment[], language: Language, today?: LocalDate): string {
  const days = new Map<LocalDate, LocalTime[]>();
  for (const { date, time } of moments.slice(0, MAX_OPTIONS)) days.set(date, [...(days.get(date) ?? []), time]);
  const said = [...days].map(([date, times]) => `${sayDate(date, language, today)}${language === "en" ? "," : ""} ${joined(times.map((time) => atTime(time, language)), language)}`);
  return said.length < 2 ? (said[0] ?? "") : `${said.slice(0, -1).join("; ")}; ${language === "es" ? "o" : "or"} ${said.at(-1) ?? ""}`;
}

// ---------------------------------------------------------------- money, phones, emails

const COINS: Record<string, Record<Language, readonly [one: string, many: string]>> = {
  usd: { en: ["dollar", "dollars"], es: ["dólar", "dólares"] },
  eur: { en: ["euro", "euros"], es: ["euro", "euros"] },
  mxn: { en: ["peso", "pesos"], es: ["peso", "pesos"] },
};
const CENTS: Record<Language, readonly [one: string, many: string]> = { en: ["cent", "cents"], es: ["centavo", "centavos"] };

export function sayMoney(amount: number, language: Language, currency = "usd"): string {
  const total = Math.round(amount * 100);
  const [whole, cents] = [Math.floor(total / 100), total % 100];
  const [one, many] = (COINS[currency] ?? COINS.usd)?.[language] ?? ["", ""];
  const [cent, centMany] = CENTS[language];
  const count = (value: number, single: string, several: string): string => `${language === "es" ? beforeNoun(sayNumber(value, "es")) : sayNumber(value, "en")} ${value === 1 ? single : several}`;
  const parts = [...(whole === 0 && cents > 0 ? [] : [count(whole, one, many)]), ...(cents === 0 ? [] : [count(cents, cent, centMany)])];
  return parts.join(language === "es" ? " con " : " and ");
}

/** In the groups that people use, with a pause between them. */
export function sayPhone(phone: string, language: Language): string {
  const digits = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  const groups = digits.length === 10 ? [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6)] : digits.length === 7 ? [digits.slice(0, 3), digits.slice(3)] : (digits.match(/\d{1,3}/g) ?? []);
  return groups.map((group) => sayDigits(group, language)).join(", ");
}

const SIGNS: Record<Language, Readonly<Record<string, string>>> = {
  en: { "@": "at", ".": "dot", "-": "dash", _: "underscore", "+": "plus" },
  es: { "@": "arroba", ".": "punto", "-": "guion", _: "guion bajo", "+": "más" },
};
/** Everybody knows how they are written. */
const KNOWN_DOMAINS = new Set(["gmail", "outlook", "hotmail", "yahoo", "icloud", "example"]);

/** Letter by letter, except a domain that everybody knows: "L, A, U, R, A, at, example, dot, test". */
export function spellEmail(email: string, language: Language): string {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  const letter = (character: string): string => SIGNS[language][character] ?? (/\d/.test(character) ? sayDigits(character, language) : character.toUpperCase());
  const [name = "", ...rest] = domain.split(".");
  const said = [...[...local].map(letter), letter("@"), ...(KNOWN_DOMAINS.has(name) ? [name] : [...name].map(letter)), ...rest.flatMap((part) => [letter("."), part])];
  return said.join(", ");
}

// ---------------------------------------------------------------- any text

const TIME = /(?<![\d:$.,])(\d{1,2})(?::(\d{2}))?\s?([ap])(?:\.\s?m\.|\s?m\b)|(?<![\d:$.,])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/giu;
const MONEY = /(?:US)?\$\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?|(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?\s?(?:USD|dollars|dólares)\b/giu;
const EMAIL = /[^\s@,;:<>()[\]"']+@[^\s@,;:<>()[\]"']+\.\p{L}{2,}/gu;
const LINK = /(?:https?:\/\/|www\.)\S+/giu;
const PLAIN_NUMBER = /(?<![\p{L}\d])(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?(?![\p{L}\d])/gu;

const MONTH_DAY = new RegExp(`\\b(${MONTHS.en.join("|")}) (\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])`, "g");

const toNumber = (whole = "", decimals = ""): number => Number(`${whole.replaceAll(",", "")}${decimals}`);

/** What any text of ours becomes before it is heard: no lists, links, symbols or digits. */
export function forSpeech(text: string, language: Language): string {
  const isSpanish = language === "es";
  const article = (time: string): string => (isSpanish ? atTime(time, "es").replace(/^a /, "") : sayTime(time, "en"));
  let said = text
    // The source of an answer is for who reads it.
    .replace(/\s*\[\d{1,2}\]/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(LINK, isSpanish ? "nuestra página web" : "our website")
    .replace(EMAIL, (email) => spellEmail(email, language));
  for (const { text: phone } of findPhones(said)) said = said.replace(phone, sayPhone(phone, language));
  said = said
    // The end of a line of a list is the end of a sentence.
    .replace(/[ \t]*\n[ \t]*(?:[-*•]|\d{1,2}[.)])[ \t]+/g, "\n")
    .replace(/^[ \t]*(?:[-*•]|\d{1,2}[.)])[ \t]+/, "")
    .replace(/([^\s.,;:!?])[ \t]*\n+/g, "$1. ")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g, (date: string) => sayDate(date, language))
    .replace(/((?:las|la)\s)?(?<![\d:$.,])\d{1,2}(?::\d{2})?\s?[ap](?:\.\s?m\.|\s?m\b)|((?:las|la)\s)?(?<![\d:$.,])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d:])/giu, (found: string) =>
      found.replace(/^las?\s/i, "").replace(TIME, (_, hour: string | undefined, minute: string | undefined, half: string | undefined, hour24: string | undefined, minute24: string | undefined) => {
        if (hour24 !== undefined) return article(`${hour24.padStart(2, "0")}:${minute24 ?? "00"}`);
        const value = (Number(hour) % 12) + (half?.toLowerCase() === "p" ? 12 : 0);
        return article(`${String(value).padStart(2, "0")}:${minute ?? "00"}`);
      }),
    )
    .replace(isSpanish ? /(?<!\d)1 de (?=enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)/gi : MONTH_DAY, (found: string, month: string, day: string) =>
      isSpanish ? "primero de " : Number(day) >= 1 && Number(day) <= 31 ? `${month} ${ordinal(Number(day))}` : found,
    )
    .replace(MONEY, (_, a?: string, b?: string, c?: string, d?: string) => sayMoney(toNumber(a ?? c, b ?? d), language))
    .replace(/(\d+(?:\.\d+)?)\s?%/g, (_, value: string) => `${sayNumber(Number(value), language)} ${isSpanish ? "por ciento" : "percent"}`)
    .replace(/(\d)\s?[–—-]\s?(?=\d)/g, isSpanish ? "$1 a " : "$1 to ")
    // Codes, letter by letter: "JOB-1042".
    .replace(/(?<![\p{L}\d-])(\p{Lu}{1,5})-(\d+)(?![\p{L}\d])/gu, (_, letters: string, digits: string) => `${[...letters].join(" ")}, ${sayDigits(digits, language)}`)
    .replace(PLAIN_NUMBER, (_, whole: string, decimals?: string) => sayNumber(toNumber(whole, decimals), language))
    .replace(/&/g, isSpanish ? " y " : " and ")
    .replace(/\s?[|–—•]\s?/g, ", ")
    .replace(/(\p{L})\/(?=\p{L})/gu, isSpanish ? "$1 o " : "$1 or ")
    .replace(/[*_#`~<>[\]{}|\\^=«»"“”()/$%@+]/g, " ");
  // A digit glued to letters, such as "3rd" or "A4".
  said = said.replace(/\d+/g, (digits) => ` ${sayNumber(Number(digits), language)} `);
  return said.replace(/\s+/g, " ").replace(/\s+([.,;:!?])/g, "$1").replace(/([.,;:])(?:\s?[.,;:])+/g, "$1").trim();
}

/** Whole sentences that fit. A cut sentence can say the opposite. */
export function firstSentences(text: string, maxChars: number): string {
  let result = "";
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    if (result !== "" && result.length + sentence.length + 1 > maxChars) break;
    result = result === "" ? sentence : `${result} ${sentence}`;
  }
  return result;
}
