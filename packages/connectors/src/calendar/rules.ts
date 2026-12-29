/* How a business works, and which times that leaves free. Every calendar offers with these same rules. */
import { AppError, type Slot } from "@ai-agents/contracts";
import { addDays, fold, fromLocal, toLocal, weekdayOf, type LocalDate, type LocalTime } from "@ai-agents/core";

export interface OpenHours {
  from: LocalTime;
  /** "24:00" is the end of the day. */
  to: LocalTime;
}

/** How a business works. A break is the space between two open hours. */
export interface CalendarRules {
  /** IANA name of the zone that all these hours are in. */
  timeZone: string;
  /** Minutes of each service, by its name. */
  services: Readonly<Record<string, number>>;
  /** By day of the week, where 0 is Sunday. A visit fits whole inside one of them. */
  hours: Readonly<Partial<Record<number, readonly OpenHours[]>>>;
  /** They replace the hours of that day: "2026-11-26", or "*-12-25" for every year. Empty is closed. */
  specialDays?: Readonly<Record<string, readonly OpenHours[]>>;
  /** No visit starts earlier than this, although it is open. */
  firstStart?: LocalTime;
  /** No visit starts later than this. */
  lastStart?: LocalTime;
  /** To go from one visit to the next one. */
  marginMinutes: number;
  /** A visit can start every so many minutes. */
  stepMinutes: number;
  /** Nobody can arrive in five minutes. */
  noticeMinutes: number;
  /** How far ahead somebody can book. */
  horizonDays: number;
}

export const MINUTE = 60_000;
const minutesOf = (time: LocalTime): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const timeOf = (minutes: number): LocalTime => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
/** With or without the country code. */
export const phoneKey = (phone: string | undefined): string => (phone ?? "").replace(/\D/g, "").slice(-10);
export const emailKey = (email: string | undefined): string => (email ?? "").trim().toLowerCase();

export function serviceOf(rules: CalendarRules | undefined, service: string): { rules: CalendarRules; service: string; minutes: number } {
  const found = Object.entries(rules?.services ?? {}).find(([name]) => fold(name) === fold(service));
  if (rules === undefined || found === undefined) throw new AppError("not_found", "Nobody gives that service");
  return { rules, service: found[0], minutes: found[1] };
}

export interface Interval {
  from: number;
  to: number;
}

export interface SlotQuery {
  rules: CalendarRules;
  minutes: number;
  /** The ones that start from `from`, and before `to`. */
  from: Date;
  to: Date;
  now: Date;
  /** What is already taken, without the margin. */
  busy: readonly Interval[];
}

export function freeSlots({ rules, minutes, from, to, now, busy }: SlotQuery): Slot[] {
  const first = Math.max(from.getTime(), now.getTime() + rules.noticeMinutes * MINUTE);
  const last = Math.min(to.getTime(), now.getTime() + rules.horizonDays * 24 * 60 * MINUTE);
  if (!(first < last)) return [];
  const margin = rules.marginMinutes * MINUTE;
  const taken = busy.map((one) => ({ from: one.from - margin, to: one.to + margin }));

  const slots: Slot[] = [];
  const end = toLocal(new Date(last), rules.timeZone).date;
  for (let day = toLocal(new Date(first), rules.timeZone).date; day <= end; day = addDays(day, 1)) {
    for (const start of startsOf(day, rules, minutes)) {
      const finish = start + minutes * MINUTE;
      if (start < first || start >= last || taken.some((one) => start < one.to && finish > one.from)) continue;
      slots.push({ startsAt: new Date(start).toISOString(), endsAt: new Date(finish).toISOString() });
    }
  }
  return slots;
}

/** Instants at which a visit of that length could start that day, if nothing was booked. */
function startsOf(day: LocalDate, { timeZone, hours, specialDays = {}, firstStart = "00:00", lastStart = "24:00", stepMinutes }: CalendarRules, minutes: number): number[] {
  const open = specialDays[day] ?? specialDays[`*${day.slice(4)}`] ?? hours[weekdayOf(day)] ?? [];
  const instantOf = (time: LocalTime): number | undefined =>
    (time === "24:00" ? fromLocal({ date: addDays(day, 1), time: "00:00" }, timeZone) : fromLocal({ date: day, time }, timeZone))?.getTime();
  const starts = open.flatMap(({ from, to }) => {
    const close = instantOf(to);
    const found: number[] = [];
    for (let minute = minutesOf(from); minute < minutesOf(to) && minute <= minutesOf(lastStart); minute += stepMinutes) {
      if (minute < minutesOf(firstStart)) continue;
      // Undefined in the hour that the spring change skips. The visit lasts the same, also when the clock changes in the middle.
      const start = instantOf(timeOf(minute));
      if (start !== undefined && close !== undefined && start + minutes * MINUTE <= close) found.push(start);
    }
    return found;
  });
  return starts.sort((a, b) => a - b);
}
