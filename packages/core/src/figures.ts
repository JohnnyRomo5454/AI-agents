import { findPhones } from "./contacts.ts";
import { fold } from "./text.ts";

/**
 * Finds the figures of a text and writes each one in a single way, so "$1,200" and "1200 dólares" can be compared,
 * and "3 PM" with "15:00". English and Spanish.
 */

export type FigureKind = "money" | "percent" | "duration" | "months" | "time" | "date" | "phone" | "email" | "link" | "code" | "number";

export interface Figure {
  kind: FigureKind;
  /**
   * How it can be read, each one in a form that compares as text: `1200`, `15:00`, `2026-07-21` (`*` in the part
   * that is not said). Durations are in minutes. "At 3" has two, because it does not say morning or afternoon.
   */
  values: readonly string[];
  /** Only for money, and only when it is said. A "$" alone can be of dollars or of pesos. */
  currency?: string;
  /** As it was written, in lowercase and without accents. */
  text: string;
  /** Where it starts in `folded`. */
  at: number;
}

export interface FiguresRead {
  figures: Figure[];
  /** The text that was read: folded, and with its numbers in digits. */
  folded: string;
  /** The folded text without its figures. Codes and plain numbers stay: "3 bedrooms" says what is being talked about. */
  rest: string;
}

/** "＄４５", "$٤٥" and "④⑤" are read like "$45": a price in other digits is still a price. */
const OTHER_DIGIT = /[^\d\P{Nd}]|[\uFF01-\uFF5E\uFE69\u2460-\u2473]|(?<!\p{L})[\u2070\u00B9\u00B2\u00B3\u2074-\u2079]/gu;
function plainDigit(found: string): string {
  const usual = found.normalize("NFKC");
  if (!/[^\d\P{Nd}]/u.test(usual)) return usual;
  // Every other alphabet has its ten digits together and in order.
  const code = usual.codePointAt(0) ?? 0;
  let zero = code;
  while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return String(code - zero);
}
/** What a person reads: without the invisible characters that cut a word or a number in two. */
const asRead = (text: string): string => text.replace(/\p{Cf}/gu, "").replace(OTHER_DIGIT, plainDigit);

const N = String.raw`\d+(?:[.,]\d+)*`;
const BETWEEN = String.raw`\s?(?:-|–|—|to|a|or|o|and|y)\s?`;

/** "1,200" and "1.200" are one thousand two hundred; "38.00" is 38 and "0.125" is a decimal. */
function toNumber(written: string): number {
  const whole = /^0[.,]/.test(written) ? written : written.replace(/[.,](?=\d{3}(?!\d))/g, "");
  return Number(whole.replace(",", "."));
}
const plain = (value: number): string => String(Math.round(value * 100) / 100);

// ---------------------------------------------------------------- numbers in words

const SMALL_NUMBERS: Readonly<Record<string, number>> = Object.fromEntries(
  [
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty",
    "cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve",
  ].flatMap((words) => words.split(" ").map((word, value) => [word, value] as const)),
);
const LARGE_NUMBERS: Readonly<Record<string, number>> = {
  ...Object.fromEntries("thirty forty fifty sixty seventy eighty ninety".split(" ").map((word, index) => [word, 30 + index * 10])),
  ...Object.fromEntries("treinta cuarenta cincuenta sesenta setenta ochenta noventa".split(" ").map((word, index) => [word, 30 + index * 10])),
  ...Object.fromEntries("cien doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos".split(" ").map((word, index) => [word, (index + 1) * 100])),
  ciento: 100,
};
const ADDED = { ...SMALL_NUMBERS, ...LARGE_NUMBERS };
const NUMBER_WORD = `(?:${[...Object.keys(ADDED), "hundred", "thousand", "mil"].join("|")})`;
const NUMBER_WORDS = new RegExp(String.raw`(?<![\p{L}\d])${NUMBER_WORD}(?:(?:[\s-]|\s(?:and|y)\s)${NUMBER_WORD})*(?![\p{L}\d])`, "gu");

/** "one hundred and twenty" and "ciento veinte" are 120. Things in a row, like "two, three", are not one number. */
function readNumberWords(words: string): string {
  const parts = words.split(/[\s-]+/);
  const joined: string[] = [];
  let total = 0;
  let current = 0;
  let last = Infinity;
  let link = "";
  for (const part of parts) {
    if (part === "and" || part === "y") {
      link = `${part} `;
      continue;
    }
    if (part === "hundred") {
      current = Math.max(1, current) * 100;
      last = 100;
    } else if (part === "thousand" || part === "mil") {
      total += Math.max(1, current) * 1000;
      current = 0;
      last = 1000;
    } else {
      const value = ADDED[part] ?? 0;
      // "Twenty five" adds up, but "two five" and "five twenty" are two numbers.
      const fits = last === Infinity || value < (last >= 100 ? last : last >= 20 && last < 100 ? 10 : 0);
      if (!fits) {
        // "Two and four" keep what is between them.
        joined.push(`${total + current} ${link}`);
        [total, current] = [0, 0];
      }
      current += value;
      last = value;
    }
    link = "";
  }
  return `${joined.join("")}${total + current}`;
}

/** "Once it is approved" is English. Eleven is said after some words and before others. */
const BEFORE_ONCE = /(?<!\p{L})(?:las|los|son|de|desde|hasta|cuesta|cuestan|vale|valen|por|unos|unas|tenemos|hay|y) $/u;
const AFTER_ONCE = /^\s?(?:dolares|pesos|euros|centavos|por ciento|%|horas?|dias?|semanas?|mes(?:es)?|anos?|minutos?|de la|y media)(?!\p{L})/u;

const numberFrom = (found: string, at: number, text: string): string =>
  found === "once" && !BEFORE_ONCE.test(text.slice(0, at)) && !AFTER_ONCE.test(text.slice(at + found.length)) ? found : readNumberWords(found);

const ORDINALS = "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth".split(" ");
const ORDINAL = [...ORDINALS, "thirtieth"].join("|");
const ordinalValue = (word: string): number => (word === "thirtieth" ? 30 : ORDINALS.indexOf(word) + 1);
const TENS_ORDINAL = new RegExp(`(?<!\\p{L})(twenty|thirty)[- ](${ORDINALS.slice(0, 9).join("|")})(?!\\p{L})`, "gu");
const MONTH_NAMES = "january|february|march|april|may|june|july|august|september|october|november|december";
const MONTH_ORDINAL = new RegExp(`(?<!\\p{L})(${MONTH_NAMES}) (?:the )?(${ORDINAL})(?!\\p{L})`, "gu");
const ORDINAL_OF_MONTH = new RegExp(`(?<!\\p{L})(${ORDINAL}) of (?=(?:${MONTH_NAMES})(?!\\p{L}))`, "gu");

const DIGIT_WORDS: Readonly<Record<string, string>> = { oh: "0", o: "0", una: "1", ...Object.fromEntries(Object.entries(SMALL_NUMBERS).filter(([, value]) => value < 10).map(([word, value]) => [word, String(value)])) };
const DIGIT = `(?:(?:double|doble) )?(?:${Object.keys(DIGIT_WORDS).join("|")}|\\d)`;
/** "Five one two, five five five, oh one four two": a phone, said digit by digit. */
const DICTATED = new RegExp(`(?<![\\p{L}\\d])${DIGIT}(?:[\\s,.-]{1,3}${DIGIT}){5,}(?![\\p{L}\\d])`, "gu");

function readDictated(found: string): string {
  // "2026-07-21" has no words and is not one: only what is said digit by digit.
  if (/\d{2}/.test(found)) return found;
  const digits = [...found.matchAll(/(double |doble )?(\p{L}+|\d)/gu)].map(([, twice, word = ""]) => (DIGIT_WORDS[word] ?? word).repeat(twice === undefined ? 1 : 2)).join("");
  if (digits.length < 7) return found;
  return digits.length === 7 ? `${digits.slice(0, 3)}-${digits.slice(3)}` : digits;
}

const earlier = (hour: string): number => (Number(hour) + 10) % 12 + 1;
const SAID_HALF = String.raw`(?=\s?(?:a\.?\s?m\b|p\.?\s?m\b|(?:de|por|en) la (?:manana|tarde|noche)|in the (?:morning|afternoon|evening)|at night))`;

/** Times as they are said: "half past three", "las tres y media", "three thirty in the afternoon". */
const withClockTimes = (text: string): string =>
  text
    .replace(/(?<!\p{L})half past (\d{1,2})(?!\d)/gu, "at $1:30")
    .replace(/(?<!\p{L})(?:a )?quarter (?:past|after) (\d{1,2})(?!\d)/gu, "at $1:15")
    .replace(/(?<!\p{L})(?:a )?quarter (?:to|of|before) (\d{1,2})(?!\d)/gu, (_, hour: string) => `at ${earlier(hour)}:45`)
    .replace(/(?<!\p{L})(las?) (\d{1,2}) y media(?!\p{L})/gu, "$1 $2:30")
    .replace(/(?<!\p{L})(las?) (\d{1,2}) y cuarto(?!\p{L})/gu, "$1 $2:15")
    .replace(/(?<!\p{L})(las?) (\d{1,2}) menos cuarto(?!\p{L})/gu, (_, article: string, hour: string) => `${article} ${earlier(hour)}:45`)
    .replace(new RegExp(`(?<![\\p{L}\\d.,:/-])(?<!\\d )(\\d{1,2}) ([0-5]\\d)${SAID_HALF}`, "gu"), "$1:$2")
    .replace(/(?<!\p{L})(at|las) (\d{1,2}) ([0-5]\d)(?![\d.,:]| ?\p{L})/gu, "$1 $2:$3")
    .replace(/(?<![\p{L}\d.,:/-])(\d{1,2}) (?:oh|o) (\d)(?!\d)/gu, "$1:0$2")
    .replace(new RegExp(`(?<!\\p{L})(?<!entre )(las?) (\\d{1,2}) y (\\d{1,2})${SAID_HALF}`, "gu"), (_, article: string, hour: string, minute: string) => `${article} ${hour}:${minute.padStart(2, "0")}`)
    .replace(/(\d) (?:o'clock|en punto)(?= (?:in the|at night|de la))/g, "$1");

/** Without a number, and it is a price all the same. */
const FREE = new RegExp(
  [
    "for free|free of charge|(?:at )?no (?:extra |additional )?(?:cost|charge)|(?<!\\p{L})(?:gratis|gratuit[oa]s?)|sin (?:ningun )?(?:costo|coste|cargo)(?: (?:extra|adicional))?",
    "(?<!\\p{L})(?:on the house|complimentary|(?:costs?|cost) (?:you )?nothing|(?:won't|will not|don't|do not) (?:cost (?:you )?(?:anything|a cent)|charge (?:you )?(?:anything |a cent )?for))(?!\\p{L})",
    "(?<!\\p{L})(?:no (?:(?:te|le|les) )?(?:cuesta|costara|va a costar) nada|(?:corre|va|invita) (?:por )?(?:cuenta de )?la casa|corre por nuestra cuenta|de cortesia|no (?:te|le|les) (?:cobramos|cobraremos|cobro|cobrare|vamos a cobrar)(?= (?:nada|la|el|los|las|esa|ese|esta|este|por)(?!\\p{L})))(?!\\p{L})",
  ].join("|"),
  "gu",
);

const withDigits = (folded: string): string =>
  withClockTimes(
    folded
      .replace(DICTATED, readDictated)
      .replace(TENS_ORDINAL, (_, tens: string, unit: string) => `${(tens === "twenty" ? 20 : 30) + ordinalValue(unit)}th`)
      .replace(MONTH_ORDINAL, (_, month: string, day: string) => `${month} ${ordinalValue(day)}`)
      .replace(ORDINAL_OF_MONTH, (_, day: string) => `${ordinalValue(day)} of `)
      .replace(/(?<!\p{L})primero de (?=(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|sep?tiembre|octubre|noviembre|diciembre))/gu, "1 de ")
      .replace(/(?<!\p{L})la una(?= (?:y (?:media|cuarto|\p{L}+(?: y \p{L}+)? de la)|menos cuarto|en punto|de la (?:manana|tarde|noche))|[.,;?!]|$)/gu, "la 1")
      .replace(NUMBER_WORDS, numberFrom),
  )
    .replace(/(\d) and a half (hours?|days?|weeks?|months?|years?)/g, "$1.5 $2")
    .replace(/(\d+|una?|an?|1) (hours?|horas?) (?:and a half|y media)/g, (_, count: string, unit: string) => `${/\d/.test(count) ? count : 1}.5 ${unit}`)
    .replace(/half an hour|media hora/g, "30 minutes")
    .replace(/(?<![\p{L}])(?:an?|una?) (hour|hora|day|dia|week|semana|month|mes|year|ano)(?![\p{L}])/gu, "1 $1")
    .replace(/half (?:the )?(?:price|off)|(?:a )?mitad de(?:l)? precio/g, "50%")
    .replace(/(?<!\p{L})(?:(?:an?|una?) )?(third|quarter|fifth|tercio|cuarto|quinto) (?:off|de descuento)(?!\p{L})/gu, (_, part: string) => `${/^t/.test(part) ? 33 : /^(?:f|quin)/.test(part) ? 20 : 25}%`)
    .replace(/buy (?:one|1),? (?:and )?get (?:one|1)(?: free)?|(?<![\p{L}\d])2 ?x ?1(?![\p{L}\d])|(?<!\p{L})2 por 1(?! ?[\p{L}\d])/gu, "50%")
    .replace(/(?<!\p{L})(?:an?|una?) (dollar|buck|euro|dolar|peso|cent|centavo)(?!\p{L})(?! (?:amount|sign|store|bill|de \d|maximo|minimo|total))/gu, "1 $1")
    .replace(/(\d) grand(?!\p{L})(?! (?:opening|piano|total))/gu, "$1 thousand dollars")
    .replace(FREE, "$$0");

// ---------------------------------------------------------------- each kind

type Found = Omit<Figure, "text" | "at">;
type Reader = readonly [pattern: RegExp, read: (groups: readonly (string | undefined)[], found: string) => Found[]];

const MONTHS: Readonly<Record<string, number>> = Object.fromEntries(
  ["january february march april may june july august september october november december", "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre", "jan feb mar apr may jun jul aug sep oct nov dec", "ene feb mar abr may jun jul ago sep oct nov dic"].flatMap(
    (names) => names.split(" ").map((name, index) => [name, index + 1] as const),
  ),
);
const MONTH = `(${[...Object.keys(MONTHS), "sept", "setiembre"].sort((a, b) => b.length - a.length).join("|")})\\.?`;
const DAY = String.raw`(\d{1,2})(?:st|nd|rd|th)?`;
const YEAR = String.raw`(?:,? (?:de |del |of )?(\d{4}))?`;

const two = (value: number | string): string => String(value).padStart(2, "0");
const monthOf = (name = ""): number => MONTHS[name] ?? 9;
function dates(year: string | undefined, month: number, ...days: (string | undefined)[]): Found[] {
  return days.flatMap((day) => (day !== undefined && Number(day) >= 1 && Number(day) <= 31 ? [{ kind: "date", values: [`${year ?? "*"}-${two(month)}-${two(day)}`] }] : []));
}

function slashDate(first: number, second: number, year: string | undefined): Found[] {
  const full = year === undefined ? "*" : year.length === 2 ? `20${year}` : year;
  // 5/7 is the 5th of July or the 7th of May: whoever wrote it knows.
  const readings = [[first, second], [second, first]].filter(([month = 0, day = 0]) => month >= 1 && month <= 12 && day >= 1 && day <= 31);
  return readings.length === 0 ? [] : [{ kind: "date", values: [...new Set(readings.map(([month = 0, day = 0]) => `${full}-${two(month)}-${two(day)}`))] }];
}

const HALF_DAY = 12 * 60;
type Half = "am" | "pm" | "24h" | undefined;

function time(hour: string | undefined, minute: string | undefined, half: Half): Found[] {
  const [h, m] = [Number(hour), Number(minute ?? 0)];
  if (hour === undefined || h > 24 || m > 59) return [];
  const write = (minutes: number): string => `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`;
  const start = (h % 12) * 60 + m;
  if (half === "am" && h <= 12) return [{ kind: "time", values: [write(start)] }];
  if (half === "pm" && h <= 12) return [{ kind: "time", values: [write(start + HALF_DAY)] }];
  const isClear = half === "24h" || h === 0 || h > 12 || hour.startsWith("0");
  return [{ kind: "time", values: isClear ? [write(h * 60 + m)] : [write(start), write(start + HALF_DAY)] }];
}

const HOUR = String.raw`(\d{1,2})(?::(\d{2}))?`;
const HALF = String.raw`(a\.?\s?m\b\.?|p\.?\s?m\b\.?|(?:de|por|en) la (?:manana|tarde|noche)|in the (?:morning|afternoon|evening)|at night)`;
function halfOf(written = "", hour = ""): Half {
  // Midnight: "las 12 de la noche".
  if (hour === "12" && /noche|night/.test(written)) return "am";
  return /^p|tarde|noche|afternoon|evening|night/.test(written) ? "pm" : "am";
}

const UNITS: readonly (readonly [string, "duration" | "months", number])[] = [
  ["minutes?|minutos?|mins?", "duration", 1],
  ["hours?|horas?|hrs?|h", "duration", 60],
  ["days?|dias?", "duration", 24 * 60],
  ["weeks?|semanas?", "duration", 7 * 24 * 60],
  ["months?|mes(?:es)?", "months", 1],
  ["years?|anos?", "months", 12],
];
const UNIT = `(${UNITS.map(([names]) => names).join("|")})`;
const lasting = (unit: string, ...amounts: (string | undefined)[]): Found[] => {
  const [, kind, size] = UNITS.find(([names]) => new RegExp(`^(?:${names})$`).test(unit)) ?? ["", "duration" as const, 1];
  return amounts.flatMap((amount) => (amount === undefined ? [] : [{ kind, values: [plain(toNumber(amount) * size)] }]));
};

const CURRENCY = String.raw`(us\$|mx\$|[$€£]|(?:usd|eur|gbp|mxn|dollars?|dolares|dolar|bucks?|euros?|pounds?|libras?|pesos?|cents?|centavos?)(?![\p{L}]))`;
const CURRENCIES: readonly (readonly [RegExp, string])[] = [
  [/^(?:us\$|usd|dol|buck)/, "usd"],
  [/^(?:mx|peso)/, "mxn"],
  [/^(?:€|eur)/, "eur"],
  [/^(?:£|gbp|pound|libra)/, "gbp"],
];
const THOUSANDS = String.raw`(\s?(?:k|mil|thousand)(?![\p{L}]))?`;
function money(amount: string | undefined, thousands: string | undefined, ...signs: (string | undefined)[]): Found[] {
  if (amount === undefined) return [];
  const written = signs.filter((sign) => sign !== undefined);
  const currency = written.flatMap((sign) => CURRENCIES.find(([pattern]) => pattern.test(sign))?.[1] ?? [])[0];
  const size = written.some((sign) => /^cent/.test(sign)) ? 0.01 : thousands === undefined ? 1 : 1000;
  return [{ kind: "money", values: [plain(toNumber(amount) * size)], ...(currency === undefined ? {} : { currency }) }];
}

const START = String.raw`(?<![\p{L}\d.,:/-])`;
const pattern = (source: string): RegExp => new RegExp(source, "gu");

/** In order: what one finds, the next ones no longer see. */
const READERS: readonly Reader[] = [
  [/[^\s@,;:<>()[\]"'=&/\\|]+@[^\s@,;:<>()[\]"'=&/\\|]+\.\p{L}{2,}/gu, (_, found) => [{ kind: "email", values: [found] }]],
  [
    // With a path, any ending is a link. Alone, only the ones that are not a word after a full stop without its space.
    /(?:https?:\/\/|www\.)[^\s<>"'`)\]|]+|(?<!\p{L})(?:javascript|vbscript|data):[^\s"'`|]+|(?<![\p{L}\d@.-])(?:[\p{L}\d-]+\.)+(?:(?:com|net|org|io|info|biz|xyz|ru|cn|ly|me|co|app|link|top|shop|store|site|online|dev|ai|mx|es|us|uk|test|club|tk|ml|ga|cf|gq|zip|mov|finance|money|bank|live|pro|page|website|tech|cloud|support|services|agency|vip|win|icu|cam|mobi|cc|tv|gg|pw|su|eu|ca|fr|br|ar|cl|pe|ec|uy|space|fun|click|work|help|center|solutions|digital|world|life|today|email)(?![\p{L}\d-])(?:[/?#][^\s<>"'`)\]|]*)?|\p{L}{2,}\/[^\s<>"'`)\]|]*)/gu,
    (_, found) => [{ kind: "link", values: [found.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").replace(/[/.,;:!?*]+$/, "")] }],
  ],
  [
    /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?:[t ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}:?\d{2})?)?(?!\d)/gu,
    ([year, month, day, hour, minute]) => [...dates(year, Number(month), day), ...time(hour, minute, "24h")],
  ],
  [pattern(`${START}${MONTH} ${DAY}(?:${BETWEEN}${DAY}(?! ?(?::|am|pm|a\\.|p\\.)))?(?!\\d)${YEAR}(?!\\d)`), ([month, day, until, year]) => dates(year, monthOf(month), day, until)],
  [pattern(`${START}${DAY}(?:(?:${BETWEEN}| al )${DAY})? (?:de |of )?${MONTH}(?![\\p{L}\\d])${YEAR}(?!\\d)`), ([day, until, month, year]) => dates(year, monthOf(month), day, until)],
  [/(?<![\d/])24\/7(?![\d/])/gu, () => [{ kind: "time", values: ["24/7"] }]],
  [/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/gu, ([first, second, year]) => slashDate(Number(first), Number(second), year)],
  [
    pattern(`${START}${HOUR}(?:${BETWEEN}(?:las )?${HOUR})?\\s?${HALF}`),
    ([hour, minute, hour2, minute2, half]) =>
      hour2 === undefined ? time(hour, minute, halfOf(half, hour)) : [...time(hour, minute, undefined), ...time(hour2, minute2, halfOf(half, hour2))],
  ],
  [/(?<![\d:])(\d{1,2}):(\d{2})(?::\d{2})?(?![\d:])/gu, ([hour, minute]) => time(hour, minute, undefined)],
  [/(?<![\p{L}])(?:noon|midday|mediodia)(?![\p{L}])/gu, () => time("12", "0", "24h")],
  [/(?<![\p{L}])(?:midnight|medianoche)(?![\p{L}])/gu, () => time("0", "0", "24h")],
  [/(?<![\p{L}])(?:a|las|desde|hasta) la?s? ?(\d{1,2})(?![\d.,:/%]\d|\d| ?(?:%|minut|hora|dia|seman|mes|ano|usd|dolar|pesos|euro))/gu, ([hour]) => time(hour, undefined, undefined)],
  [/(?<![\p{L}])at (\d{1,2})(?= ?(?:$|[.,;!?)](?!\d)|(?:on|or|and|o'clock|tomorrow|today|until|to|sharp)(?![\p{L}])))/gu, ([hour]) => time(hour, undefined, undefined)],
  [pattern(`${CURRENCY}\\s?(${N})${THOUSANDS}(?:\\s?(?:-|–|—|to|a)\\s?(${N})(?![\\p{L}\\d]| ?(?:%|${UNIT}\\b)))?(?:\\s?${CURRENCY})?`), ([sign, amount, thousands, until, , code]) => [
    ...money(amount, thousands, code, sign),
    ...money(until, thousands, code, sign),
  ]],
  [pattern(`(?<![\\p{L}\\d.,-])(${N})(?:${BETWEEN}(${N}))?${THOUSANDS}\\s?(?:de )?${CURRENCY}`), ([amount, until, thousands, sign]) => [
    ...money(amount, thousands, sign),
    ...money(until, thousands, sign),
  ]],
  [pattern(`(?<![\\p{L}\\d.,-])(${N})(?:${BETWEEN}(${N}))?\\s?(?:%|per\\s?cent(?!\\p{L})|por ciento)`), ([amount, until]) =>
    [amount, until].flatMap((value) => (value === undefined ? [] : [{ kind: "percent", values: [plain(toNumber(value))] }]))],
  [pattern(`(?<![\\p{L}\\d.,-])(${N})(?:${BETWEEN}(${N}))?[\\s-]?(?:(?:business|working|calendar|full) )?${UNIT}(?![\\p{L}\\d])`), ([amount, until, unit = ""]) => lasting(unit, amount, until)],
  [/(?<![\p{L}\d])(\d{1,2})(?:st|nd|rd|th)(?![\p{L}\d])/gu, ([day]) => [{ kind: "date", values: [`*-*-${two(day ?? "")}`] }]],
];

/** They stay in the rest of the text. */
const STAYING: readonly Reader[] = [
  [/(?<![\p{L}\d-])\p{L}{1,6}-\d+(?![\p{L}\d])/gu, (_, found) => [{ kind: "code", values: [found] }]],
  // The address of a wallet, or an account with letters: too long to be a word.
  [/(?<![\p{L}\d])(?=\p{L}*\d)(?=\d*\p{L})[\p{L}\d]{24,}(?![\p{L}\d])/gu, (_, found) => [{ kind: "code", values: [found] }]],
  [pattern(`(?<![\\p{L}\\d.,-])(${N})(?![\\p{L}\\d])`), ([amount = ""]) => [{ kind: "number", values: [plain(toNumber(amount))] }]],
];

/** "bright-pay[.]com" and "bright-pay dot com": written so that nobody sees a link. */
const HIDDEN_DOT = /(?<=[\p{L}\d]) ?[[(] ?(?:\.|dot|punto) ?[\])] ?(?=\p{L})|(?<=[\p{L}\d]) (?:dot|punto) (?=(?:com|net|org|co|io|info|club|site|online|shop|store|app|link)(?!\p{L}))/gu;

const LIST_MARKERS = /(?:^|\n)\s*\d{1,2}[.)](?=\s)/g;

export function readFigures(text: string): FiguresRead {
  // Only the lines say what is the marker of a list, and folding joins them.
  const folded = withDigits(fold(asRead(text).replace(LIST_MARKERS, "\n")).replace(HIDDEN_DOT, "."));
  let rest = folded;
  const figures: Figure[] = [];
  const add = (at: number, found: string, list: readonly Found[]): void => {
    for (const figure of list) figures.push({ ...figure, text: found.trim(), at });
  };
  const blank = (found: string): string => " ".repeat(found.length);

  const run = ([source, read]: Reader): string =>
    rest.replace(source, (found: string, ...args: unknown[]) => {
      const offset = args.findIndex((arg) => typeof arg === "number");
      const list = read(args.slice(0, offset) as (string | undefined)[], found);
      add(args[offset] as number, found, list);
      return list.length === 0 ? found : blank(found);
    });

  const [emails, links, isoDates, ...others] = READERS;
  for (const reader of [emails, links, isoDates]) if (reader !== undefined) rest = run(reader);
  for (const { text: found, at } of findPhones(rest)) {
    add(at, found, [{ kind: "phone", values: [found.replace(/\D/g, "")] }]);
    rest = rest.slice(0, at) + blank(found) + rest.slice(at + found.length);
  }
  for (const reader of others) rest = run(reader);
  const hidden = rest;
  for (const reader of STAYING) rest = run(reader);
  return { figures: figures.sort((a, b) => a.at - b.at), folded, rest: hidden.replace(/\s+/g, " ").trim() };
}

const isSameDate = (a: string, b: string): boolean => {
  const others = b.split("-");
  return a.split("-").every((part, index) => part === "*" || others[index] === "*" || part === others[index]);
};
/** With or without the country code. */
const isSamePhone = (a: string, b: string): boolean => a.endsWith(b) || b.endsWith(a);

/** Whether both can be the same one. "$50" and "50 pesos" can; "50 dollars" and "50 pesos" cannot. */
export function sameFigure(a: Figure, b: Figure): boolean {
  if (a.kind !== b.kind) return false;
  if (a.currency !== undefined && b.currency !== undefined && a.currency !== b.currency) return false;
  // A "$" is not a euro, although it does not say of which country.
  const isDollarSign = (one: Figure): boolean => one.currency === undefined && one.text.includes("$");
  if ((isDollarSign(a) && /eur|gbp/.test(b.currency ?? "")) || (isDollarSign(b) && /eur|gbp/.test(a.currency ?? ""))) return false;
  const same = a.kind === "date" ? isSameDate : a.kind === "phone" ? isSamePhone : (one: string, other: string) => one === other;
  return a.values.some((one) => b.values.some((other) => same(one, other)));
}
