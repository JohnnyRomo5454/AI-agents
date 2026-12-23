/** "Tomorrow at three", "a fin de mes": what a caller says, turned into days and hours by code. A model that counts days makes mistakes. */
import { addDays, isRealDate, readFigures, weekdayOf, type Figure, type LocalDate, type LocalTime } from "@ai-agents/core";

export interface When {
  /** Both included. Absent when no day was said. */
  days?: { from: LocalDate; to: LocalDate };
  /** The hour that was said. Two when it was not said whether in the morning or in the afternoon. */
  times: readonly LocalTime[];
  /** Between which hours: "in the morning", "after two". The second one is not included. */
  between?: { from: LocalTime; to: LocalTime };
  /**
   * - `not_a_date`: the calendar does not have it, such as February 30
   * - `past`: it has gone by
   * - `mismatch`: "Tuesday the twenty-second", and the twenty-second is a Wednesday
   * - `several`: more than one day that are not next to each other
   */
  problem?: "not_a_date" | "past" | "mismatch" | "several";
}

const word = (alternatives: string): RegExp => new RegExp(`(?<!\\p{L})(?:${alternatives})(?!\\p{L})`, "u");
const DAYS: readonly RegExp[] = ["sundays?|domingos?", "mondays?|lunes", "tuesdays?|martes", "wednesdays?|miercoles", "thursdays?|jueves", "fridays?|viernes", "saturdays?|sabados?"].map(word);
const MONTHS: readonly RegExp[] = [
  "january|enero", "february|febrero", "march|marzo", "april|abril", "may|mayo", "june|junio", "july|julio", "august|agosto", "september|sep?tiembre", "october|octubre", "november|noviembre", "december|diciembre",
].map((names) => new RegExp(`(?<!\\p{L})(?:in|de|en|of|next|early|late|mid) (?:${names})(?!\\p{L})`, "u"));

const MORNING = word("(?:in|por|en|de) (?:the |la )?(?:morning|manana)|morning|temprano|madrugada|early in the day|primera hora");
const AFTERNOON = word("afternoon|(?:por|en|de|a) la tarde|tarde");
const EVENING = word("evening|tonight|at night|esta noche|(?:por|en|de) la noche");
/** After taking out "por la mañana", what is left is the day. */
const IN_THE_MORNING = /(?<!\p{L})(?:por|en|de|a) la manana(?!\p{L})/gu;

const NEXT_WEEK = word("next week|week after|(?:la )?(?:proxima semana|semana (?:que viene|proxima|siguiente))");
const THIS_WEEK = word("this week|esta semana");
const WEEKEND = word("weekend|fin de semana");
const COMING = word("next|que viene|(?:proxim|siguiente)[oa]?");
const MONTH_AFTER = word("next month|(?:el )?(?:proximo mes|mes (?:que viene|proximo|siguiente))");
const END_OF = word("(?:the )?end of|late|(?:a |para )?(?:fin(?:es)?|final(?:es)?) de(?:l)?(?! semana)");
const START_OF = word("(?:the )?(?:beginning|start) of|early|(?:a )?(?:principios?|comienzos?|inicios?) de(?:l)?");
const MIDDLE_OF = word("(?:the )?middle of|mid|(?:a )?mediados de(?:l)?");
const OF_MONTH = word("(?:the|this|del?|este) (?:month|mes)|(?:a |para )?fin(?:es)? de mes|(?:the )?end of month|month|mes");

const two = (value: number): string => String(value).padStart(2, "0");
const lastOf = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();
const monthRange = (year: number, month: number): { from: LocalDate; to: LocalDate } => ({ from: `${year}-${two(month)}-01`, to: `${year}-${two(month)}-${two(lastOf(year, month))}` });

type Days = NonNullable<When["days"]>;
type Problem = NonNullable<When["problem"]>;

/** A date that goes by all year is probably a mistake, and not a visit in eleven months. */
const FAR_DAYS = 300;
const daysBetween = (from: LocalDate, to: LocalDate): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The next time that the calendar has a date said without its year, or without its month. */
function nextDate(value: string, today: LocalDate): { date: LocalDate } | "not_a_date" | "past" {
  const [year, month, day] = value.split("-") as [string, string, string];
  const [thisYear, thisMonth] = today.split("-").map(Number) as [number, number];
  if (year !== "*") return !isRealDate(value) ? "not_a_date" : value < today ? "past" : { date: value };
  if (month === "*") {
    for (let ahead = 0; ahead < 3; ahead++) {
      const index = thisMonth - 1 + ahead;
      const date = `${thisYear + Math.floor(index / 12)}-${two((index % 12) + 1)}-${day}`;
      if (isRealDate(date) && date >= today) return { date };
    }
    return "not_a_date";
  }
  // Four years ahead: February 29 exists.
  if (![0, 1, 2, 3, 4].some((ahead) => isRealDate(`${thisYear + ahead}-${month}-${day}`))) return "not_a_date";
  const candidates = [thisYear, thisYear + 1].map((one) => `${one}-${month}-${day}`).filter((date) => isRealDate(date) && date >= today);
  const [first] = candidates;
  return first === undefined || daysBetween(today, first) > FAR_DAYS ? "past" : { date: first };
}

function monthPart(range: Days, folded: string): Days {
  const [year, month] = range.from.split("-").map(Number) as [number, number];
  const at = (day: number): LocalDate => `${year}-${two(month)}-${two(day)}`;
  if (END_OF.test(folded)) return { from: at(lastOf(year, month) - 6), to: range.to };
  if (START_OF.test(folded)) return { from: range.from, to: at(7) };
  if (MIDDLE_OF.test(folded)) return { from: at(11), to: at(20) };
  return range;
}

const A_DAY = "(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|domingo|lunes|martes|miercoles|jueves|viernes|sabado)";
/** "Not Tuesday, Wednesday" and "el martes no" name a day to leave out. "Why not Tuesday?" proposes it. */
const REJECTED = new RegExp(`(?<!why )(?<!\\p{L})(?:not(?: on)?|no el) ${A_DAY}(?!\\p{L})|(?<!\\p{L})(?:el )?${A_DAY} no(?=\\s*(?:[,.;]|puedo|me |$))`, "gu");

/** Without the days that they rejected, when another one is left. */
function accepted(said: string): string {
  const rest = said.replace(REJECTED, " ");
  return DAYS.some((pattern) => pattern.test(rest)) ? rest : said;
}

/** Undefined when no day is said. */
function daysIn(folded: string, dates: readonly Figure[], durations: readonly Figure[], today: LocalDate): Days | Problem | undefined {
  const said = accepted(folded.replace(IN_THE_MORNING, " "));
  const weekdays = DAYS.flatMap((pattern, index) => (pattern.test(said) ? [index] : []));
  const only = (date: LocalDate): Days => ({ from: date, to: date });

  const [first] = dates;
  if (first !== undefined) {
    if (dates.length > 1 || first.values.length > 1) return "several";
    const next = nextDate(first.values[0] ?? "", today);
    if (typeof next === "string") return next;
    const { date } = next;
    if (weekdays.length === 1 && weekdayOf(date) !== weekdays[0]) return "mismatch";
    return only(date);
  }

  if (word("day after tomorrow|pasado manana").test(said)) return only(addDays(today, 2));
  if (word("tomorrow|manana").test(said)) return only(addDays(today, 1));
  if (word("yesterday|ayer").test(said)) return "past";
  if (word("today|tonight|hoy|esta (?:manana|tarde|noche)|this (?:morning|afternoon|evening)").test(folded)) return only(today);

  // "In two weeks", "dentro de 3 días". "It takes 2 hours" says no day.
  const [ahead] = durations.filter(({ values }) => Number(values[0]) % (24 * 60) === 0);
  if (ahead !== undefined && word("in|en|dentro de|from (?:now|today)").test(said)) return only(addDays(today, Number(ahead.values[0]) / (24 * 60)));

  const monday = addDays(today, -((weekdayOf(today) + 6) % 7));
  if (weekdays.length > 0) {
    const [weekday = 0, ...others] = weekdays;
    const inWeek = (start: LocalDate, day: number): LocalDate => addDays(start, (day + 6) % 7);
    // "Tuesday or Wednesday" is a range. "Monday or Friday" is two questions.
    const last = others.at(-1);
    if (others.length > 1 || (last !== undefined && (last - weekday + 7) % 7 !== 1 && (weekday - last + 7) % 7 !== 1)) return "several";
    const isNextWeek = NEXT_WEEK.test(said) || /(?<!\p{L})next (?:mon|tues|wednes|thurs|fri|satur|sun)day/u.test(said);
    // On a Tuesday, "Tuesday" is the next one: for this one people say "today".
    const coming = (day: number): LocalDate => (isNextWeek ? inWeek(addDays(monday, 7), day) : addDays(today, (day - weekdayOf(today) + 6) % 7 + 1));
    const found = [weekday, ...others].map(coming).sort();
    return { from: found[0] ?? today, to: found.at(-1) ?? today };
  }
  if (WEEKEND.test(said)) {
    const isWeekend = weekdayOf(today) % 6 === 0;
    // On a weekend, "the next one" is the following one. Midweek, "el fin de semana que viene" is the one that comes.
    const isFollowing = COMING.test(said) && (isWeekend || /next/.test(said));
    const from = isFollowing ? addDays(monday, 12) : isWeekend ? today : addDays(monday, 5);
    return { from, to: weekdayOf(from) === 0 ? from : addDays(from, 1) };
  }
  if (NEXT_WEEK.test(said)) return { from: addDays(monday, 7), to: addDays(monday, 13) };
  if (THIS_WEEK.test(said)) return { from: today, to: addDays(monday, 6) };

  const [year, month] = today.split("-").map(Number) as [number, number];
  const named = MONTHS.findIndex((pattern) => pattern.test(said)) + 1;
  const following = month === 12 ? monthRange(year + 1, 1) : monthRange(year, month + 1);
  const range = named > 0 ? monthRange(named < month ? year + 1 : year, named) : MONTH_AFTER.test(said) ? following : OF_MONTH.test(said) ? monthRange(year, month) : undefined;
  if (range === undefined) return undefined;
  const part = monthPart(range, said);
  // On the 30th, "at the beginning of the month" is the one that comes.
  if (part.to < today) return named > 0 || MONTH_AFTER.test(said) ? "past" : monthPart(following, said);
  return { from: part.from < today ? today : part.from, to: part.to };
}

const MINUTES = (time: LocalTime): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const inside = (time: LocalTime, { from, to }: NonNullable<When["between"]>): boolean => MINUTES(time) >= MINUTES(from) && MINUTES(time) < MINUTES(to);

/** Whoever answers "three" to "at what time?" says only that. */
const BARE_HOUR = /^\W*(?:(?:no|at|a|a las|las|la|maybe|around|about|like|say|better|mejor|como|tal vez|quizas|sobre|yes|si)\W+)*(\d{1,2})(?:[: ]([0-5]\d))?(?:\W+(?:o'clock|en punto|please|por favor|then|entonces|instead|better|mejor|is fine|works|esta bien))*\W*$/u;

/** "After two" is an hour, although nobody says "at". */
const LOOSE_HOUR = /(?<!\p{L})(after|before|until|till|by|between|despues de|antes de|a partir de|entre|hasta) (?:las? )?(\d{1,2})(?: (and|y) (?:las? )?(\d{1,2}))?(?![\d:./]| ?(?:%|\p{L}*(?:hour|hora|day|dia|week|semana|month|mes|minut|dollar|dolar)|st\b|nd\b|rd\b|th\b))/gu;

/** "At four for a repair": what comes after says that it is an hour, and not the number of a house. */
const HOUR_AND_MORE =
  /(?<!\p{L})(at|a las?) (\d{1,2})(?= (?:for|on|or|and|if|to|with|in|instead|please|then|works|is|would|today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|better|para|por|de|o|y|si|con|el|hoy|mejor|me|esta|estaria|entonces|lunes|martes|miercoles|jueves|viernes|sabado|domingo)(?!\p{L}))/gu;

export function readWhen(text: string, today: LocalDate): When {
  const { figures, folded } = readFigures(
    readFigures(text).folded.replace(HOUR_AND_MORE, "$1 $2,").replace(LOOSE_HOUR, (_, link: string, hour: string, and: string | undefined, other = "") => `${link} a las ${hour}${and === undefined ? "" : ` ${and} a las ${String(other)}`}`),
  );
  // "El 21": in Spanish the day goes alone.
  const alone = figures.some(({ kind }) => kind === "date") ? undefined : /(?<!\p{L})(?:el|dia|the) (\d{1,2})(?![\d:./]| ?(?:%|dolar|peso|hora|semana|dia))/u.exec(folded)?.[1];
  // "July 50": it was heard wrong, and is not a day.
  const wrong = /(?<!\p{L})(?:january|february|march|april|may|june|july|august|september|october|november|december) (?:the )?(\d{2})(?!\d)|(?<!\p{L})(\d{2}) de (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|sep?tiembre|octubre|noviembre|diciembre)/u.exec(folded);
  const wrongDay = Number(wrong?.[1] ?? wrong?.[2] ?? 1);

  const dates = figures.filter(({ kind }) => kind === "date");
  const day = alone === undefined ? [] : [{ kind: "date" as const, values: [`*-*-${alone.padStart(2, "0")}`], text: alone, at: 0 }];
  const days = wrongDay > 31 || Number(alone ?? 1) > 31 || Number(alone ?? 1) < 1 ? "not_a_date" : daysIn(folded, [...dates, ...day], figures.filter(({ kind }) => kind === "duration"), today);

  const said: (readonly LocalTime[])[] = figures.filter(({ kind, values }) => kind === "time" && values[0] !== "24/7").map(({ values }) => values);
  const bare = said.length === 0 ? BARE_HOUR.exec(folded) : null;
  if (bare?.[1] !== undefined && Number(bare[1]) >= 1 && Number(bare[1]) <= 23) {
    const hour = Number(bare[1]);
    const write = (value: number): LocalTime => `${two(value % 24)}:${bare[2] ?? "00"}`;
    said.push(hour > 12 ? [write(hour)] : [write(hour % 12), write((hour % 12) + 12)]);
  }

  const half = MORNING.test(folded) ? { from: "00:00", to: "12:00" } : EVENING.test(folded) ? { from: "18:00", to: "24:00" } : AFTERNOON.test(folded) ? { from: "12:00", to: "20:00" } : undefined;
  const narrowed = said.map((values) => {
    const fits = half === undefined ? values : values.filter((time) => inside(time, half));
    return fits.length === 0 ? values : fits;
  });
  const [start, end] = narrowed;
  // Between hours, the one of the working day is what people mean: "after two" is not at two in the morning.
  const likely = (values: readonly LocalTime[] | undefined): LocalTime | undefined => values?.find((time) => inside(time, { from: "07:00", to: "19:00" })) ?? values?.[0];
  const isFrom = word("after|from|between|desde|despues de|a partir de|entre|past").test(folded);
  const isUntil = word("before|until|by|antes de|hasta").test(folded);

  const result: When = { times: [] };
  if (typeof days === "string") result.problem = days;
  else if (days !== undefined) result.days = days;
  if (start !== undefined && end !== undefined && (isFrom || word("to|a|or|o|and|y").test(folded))) {
    const [a = "00:00", b = "24:00"] = [likely(start), likely(end)];
    return { ...result, between: a < b ? { from: a, to: b } : { from: b, to: a } };
  }
  if (start !== undefined && (isFrom || isUntil)) {
    const limit = likely(start) ?? "12:00";
    return { ...result, between: isUntil ? { from: "00:00", to: limit } : { from: limit, to: "24:00" } };
  }
  if (start !== undefined) return { ...result, times: start };
  return half === undefined ? result : { ...result, between: half };
}
