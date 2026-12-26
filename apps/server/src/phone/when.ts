/** Moments of a business: when a month or a day starts there, and when it is no hour to write to anybody. */
import { addDays, fromLocal, toLocal, weekdayOf, type LocalDate, type LocalTime } from "@ai-agents/core";

/** In the hour that a clock skips in spring, the one after it. */
export function momentOf(date: LocalDate, time: LocalTime, timeZone: string): Date {
  const hour = Number(time.slice(0, 2));
  const later = `${String(hour + 1).padStart(2, "0")}${time.slice(2)}`;
  return fromLocal({ date, time }, timeZone) ?? fromLocal({ date, time: later }, timeZone) ?? new Date(`${date}T${time}:00Z`);
}

export interface Month {
  /** "2026-12". */
  name: string;
  from: Date;
  /** The first day of the next one, and when it starts. */
  nextDay: LocalDate;
  to: Date;
}

export function monthOf(now: Date, timeZone: string): Month {
  const { date } = toLocal(now, timeZone);
  const name = date.slice(0, 7);
  const first = `${name}-01`;
  const nextDay = `${addDays(first, 31).slice(0, 7)}-01`;
  return { name, from: momentOf(first, "00:00", timeZone), nextDay, to: momentOf(nextDay, "00:00", timeZone) };
}

/** Nobody gets a text before or after these: https://www.law.cornell.edu/cfr/text/47/64.1200 asks it for telephone solicitations, and it is good manners for any other. */
const FIRST: LocalTime = "08:00";
const LAST: LocalTime = "21:00";
const MORNING: LocalTime = "09:00";
const EVENING: LocalTime = "19:00";

const isDay = (time: LocalTime): boolean => time >= FIRST && time < LAST;

/** That moment, or the next morning when it is at night. */
export function dayAfter(moment: Date, timeZone: string): Date {
  const { date, time } = toLocal(moment, timeZone);
  if (isDay(time)) return moment;
  return momentOf(time < FIRST ? date : addDays(date, 1), MORNING, timeZone);
}

/** That moment, or the evening before when it is at night. For what is of no use later. */
export function dayBefore(moment: Date, timeZone: string): Date {
  const { date, time } = toLocal(moment, timeZone);
  if (isDay(time)) return moment;
  return momentOf(time < FIRST ? addDays(date, -1) : date, EVENING, timeZone);
}

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/** The next time, after now, that it is that day and that hour there. */
export function nextWeekly(now: Date, day: (typeof WEEKDAYS)[number], at: LocalTime, timeZone: string): { date: LocalDate; moment: Date } {
  const { date } = toLocal(now, timeZone);
  const away = (WEEKDAYS.indexOf(day) - weekdayOf(date) + 7) % 7;
  const [soon, later] = [addDays(date, away), addDays(date, away + 7)];
  const moment = momentOf(soon, at, timeZone);
  return moment.getTime() > now.getTime() ? { date: soon, moment } : { date: later, moment: momentOf(later, at, timeZone) };
}
