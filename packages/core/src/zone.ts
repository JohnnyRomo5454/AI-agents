/** Days and hours as the clock on the wall of a business says them. Instants are stored in UTC; people speak of these. */

/** "2026-07-21". It has no time and no zone. */
export type LocalDate = string;
/** "15:30". */
export type LocalTime = string;

export interface LocalMoment {
  date: LocalDate;
  time: LocalTime;
}

const DAY_MS = 24 * 60 * 60_000;
const formats = new Map<string, Intl.DateTimeFormat>();

function formatOf(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    formats.set(timeZone, format);
  }
  return format;
}

export function toLocal(instant: Date | string, timeZone: string): LocalMoment {
  const parts = formatOf(timeZone).formatToParts(new Date(instant));
  const part = (type: string): string => parts.find((one) => one.type === type)?.value ?? "";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, time: `${part("hour")}:${part("minute")}` };
}

/**
 * The instant at which that clock shows that time. Undefined when it never does: the hour that is skipped in spring.
 * The hour that is repeated in autumn is the first of the two.
 */
export function fromLocal({ date, time }: LocalMoment, timeZone: string): Date | undefined {
  const asUtc = Date.parse(`${date}T${time}:00Z`);
  if (Number.isNaN(asUtc)) return undefined;
  const found = [-DAY_MS, DAY_MS].flatMap((away) => {
    const near = new Date(asUtc + away);
    const { date: day, time: hour } = toLocal(near, timeZone);
    const offset = Date.parse(`${day}T${hour}:00Z`) - Math.floor(near.getTime() / 60_000) * 60_000;
    const instant = new Date(asUtc - offset);
    const shown = toLocal(instant, timeZone);
    return shown.date === date && shown.time === time ? [instant.getTime()] : [];
  });
  return found.length === 0 ? undefined : new Date(Math.min(...found));
}

export const addDays = (date: LocalDate, days: number): LocalDate => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** 0 is Sunday. */
export const weekdayOf = (date: LocalDate): number => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Whether the calendar has that day: February 30 is not one. */
export function isRealDate(date: LocalDate): boolean {
  const read = Date.parse(`${date}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(read) && new Date(read).toISOString().slice(0, 10) === date;
}
