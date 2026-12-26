/** When a business attends, as its owner would write it: `{ "mon-fri": "8:00-18:00", "sat": "9:00-14:00" }`. In English or in Spanish. */
import type { OpenHours } from "@ai-agents/connectors";
import type { Language } from "@ai-agents/contracts";
import { fold, isRealDate, toLocal, weekdayOf, writtenTime, type LocalDate } from "@ai-agents/core";

/** 0 is Sunday. */
const DAYS: readonly (readonly string[])[] = [
  ["sun", "sunday", "dom", "domingo"],
  ["mon", "monday", "lun", "lunes"],
  ["tue", "tuesday", "mar", "martes"],
  ["wed", "wednesday", "mie", "miercoles"],
  ["thu", "thursday", "jue", "jueves"],
  ["fri", "friday", "vie", "viernes"],
  ["sat", "saturday", "sab", "sabado"],
];
/** As people list a week. */
const FROM_MONDAY = [1, 2, 3, 4, 5, 6, 0];

export type WeekHours = Partial<Record<number, readonly OpenHours[]>>;

const dayOf = (text: string): number | undefined => {
  const index = DAYS.findIndex((names) => names.includes(fold(text)));
  return index < 0 ? undefined : index;
};

function daysOf(text: string): number[] | undefined {
  const [first = "", last, ...others] = text.split("-");
  const from = dayOf(first);
  const to = last === undefined ? from : dayOf(last);
  if (from === undefined || to === undefined || others.length > 0) return undefined;
  const start = FROM_MONDAY.indexOf(from);
  // "sat-mon" goes around the end of the week.
  return Array.from({ length: ((FROM_MONDAY.indexOf(to) - start + 7) % 7) + 1 }, (_, index) => FROM_MONDAY[(start + index) % 7] ?? 0);
}

function timeOf(text: string): string | undefined {
  const [, hour = "", minute = ""] = /^(\d{1,2}):(\d{2})$/.exec(text.trim()) ?? [];
  if (hour === "" || Number(minute) > 59 || Number(hour) > 24 || (Number(hour) === 24 && minute !== "00")) return undefined;
  return `${hour.padStart(2, "0")}:${minute}`;
}

function rangesOf(text: string): OpenHours[] | undefined {
  const ranges: OpenHours[] = [];
  for (const part of text.split(",")) {
    const [start = "", end = "", ...others] = part.split("-");
    const [from, to] = [timeOf(start), timeOf(end)];
    if (from === undefined || to === undefined || others.length > 0 || from >= to) return undefined;
    ranges.push({ from, to });
  }
  ranges.sort((a, b) => a.from.localeCompare(b.from));
  return ranges.some(({ from }, index) => from < (ranges[index - 1]?.to ?? "")) ? undefined : ranges;
}

/** What is wrong is said with the words of whoever wrote it. */
export function readHours(written: Readonly<Record<string, string>>): { hours: WeekHours } | { problem: string } {
  const hours: WeekHours = {};
  for (const [days, times] of Object.entries(written)) {
    const found = daysOf(days);
    if (found === undefined) return { problem: `"${days}" is not a day. Write it as "mon", "sat" or "mon-fri"` };
    const ranges = rangesOf(times);
    if (ranges === undefined) return { problem: `"${times}" is not a time. Write it as "8:00-18:00", or "8:00-12:00, 13:00-18:00" with a break` };
    for (const day of found) {
      if (hours[day] !== undefined) return { problem: `"${days}" repeats a day that has its hours in another line` };
      hours[day] = ranges;
    }
  }
  return { hours };
}

/** "12-25" is that day of every year; "2026-11-26" only that one. As the calendar rules name them. */
export function readClosedDay(text: string): string | undefined {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return isRealDate(text) ? text : undefined;
  // 2024 had a February 29.
  return /^\d{2}-\d{2}$/.test(text) && isRealDate(`2024-${text}`) ? `*-${text}` : undefined;
}

export interface Opening {
  timeZone: string;
  hours: WeekHours;
  closedDays: readonly string[];
}

const isClosedDay = (date: LocalDate, closedDays: readonly string[]): boolean => closedDays.includes(date) || closedDays.includes(`*${date.slice(4)}`);

export function isOpen({ timeZone, hours, closedDays }: Opening, now: Date): boolean {
  const { date, time } = toLocal(now, timeZone);
  return !isClosedDay(date, closedDays) && (hours[weekdayOf(date)] ?? []).some(({ from, to }) => time >= from && time < to);
}

const DAY_NAMES: Record<Language, readonly string[]> = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  es: ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"],
};

/** "Monday to Friday, 8:00 AM to 6:00 PM; Saturday, 9:00 AM to 2:00 PM". For the assistant to know it by heart. */
export function writtenHours(hours: WeekHours, language: Language): string {
  const words = language === "es" ? { to: "a", and: "y", never: "no abre" } : { to: "to", and: "and", never: "it does not open" };
  const said = (ranges: readonly OpenHours[] = []): string => ranges.map(({ from, to }) => `${writtenTime(from, language)} ${words.to} ${writtenTime(to, language)}`).join(` ${words.and} `);
  const groups: { first: number; last: number; text: string }[] = [];
  for (const day of FROM_MONDAY) {
    const text = said(hours[day]);
    const before = groups.at(-1);
    if (before?.text === text) before.last = day;
    else groups.push({ first: day, last: day, text });
  }
  const names = DAY_NAMES[language];
  return groups
    .filter(({ text }) => text !== "")
    .map(({ first, last, text }) => `${names[first] ?? ""}${first === last ? "" : ` ${words.to} ${names[last] ?? ""}`}, ${text}`)
    .join("; ") || words.never;
}
