/** Which free times are offered to a caller for what they asked. Two or three, never the whole week: nobody remembers it. */
import type { CalendarPort, Clock, Slot, TenantId } from "@ai-agents/contracts";
import { addDays, fromLocal, toLocal, type LocalDate, type LocalMoment, type LocalTime } from "@ai-agents/core";
import { MAX_OPTIONS, readWhen, type When } from "@ai-agents/voice";

/** A free time that can be offered. `startsAt` is what booking needs. */
export interface TimeOption extends LocalMoment {
  startsAt: string;
}

export interface FoundTimes {
  options: TimeOption[];
  /**
   * - `exact`: the time that they asked for is free, and it is the only option
   * - `free`: free times of what they asked for
   * - `other_time`: what they asked for is not free, and these are the nearest ones
   * - `none`: there is nothing free in the next weeks
   * - `ask`: it cannot be looked for yet, and `problem` says why
   */
  match: "exact" | "free" | "other_time" | "none" | "ask";
  problem?: "morning_or_afternoon" | NonNullable<When["problem"]>;
}

export interface AgendaDeps {
  calendar: CalendarPort;
  clock: Clock;
  /** IANA name of the time zone of the business. */
  timeZone: string;
  /** The first and the last hour at which a visit can start. They say what "at three" means. */
  startsBetween: { from: LocalTime; to: LocalTime };
}

/** When no day was said, and when the day that was said has nothing. */
const NEXT_DAYS = 14;
const LOOK_AHEAD_DAYS = 28;

const minutesOf = (time: LocalTime): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** Different enough to choose: one early, one late, one of another day. */
function varied(options: readonly TimeOption[]): TimeOption[] {
  const [first] = options;
  if (first === undefined) return [];
  const sameDay = options.filter(({ date }) => date === first.date);
  const early = first.time < "12:00";
  const later = sameDay.find(({ time }) => (early ? time >= "12:00" : minutesOf(time) >= minutesOf(first.time) + 60)) ?? sameDay.find(({ time }) => minutesOf(time) >= minutesOf(first.time) + 60);
  const others = options.filter(({ date }) => date > first.date);
  const next = others[0];
  const afterNext = others.find(({ date }) => next !== undefined && date > next.date);
  return [first, later, next, ...(later === undefined ? [afterNext] : [])].filter((option) => option !== undefined).slice(0, MAX_OPTIONS);
}

export class Agenda {
  readonly #deps: AgendaDeps;

  constructor(deps: AgendaDeps) {
    this.#deps = deps;
  }

  today(): LocalDate {
    return toLocal(this.#deps.clock.now(), this.#deps.timeZone).date;
  }

  local(startsAt: string): LocalMoment {
    return toLocal(startsAt, this.#deps.timeZone);
  }

  /** `when` are the words of the caller. `not` are the times that they already refused. */
  async find(tenantId: TenantId, service: string, when: string, not: readonly string[] = []): Promise<FoundTimes> {
    const today = this.today();
    const read = readWhen(when, today);
    if (read.problem !== undefined) return { match: "ask", problem: read.problem, options: [] };

    const { from, to } = this.#deps.startsBetween;
    const possible = read.times.filter((time) => time >= from && time <= to);
    if (possible.length > 1) return { match: "ask", problem: "morning_or_afternoon", options: [] };
    const time = possible[0] ?? read.times[0];

    const days = read.days ?? { from: today, to: addDays(today, NEXT_DAYS) };
    const refused = new Set(not);
    const free = (await this.#free(tenantId, service, days.from, days.to)).filter(({ startsAt }) => !refused.has(startsAt));
    if (time !== undefined) {
      const exact = free.find((option) => option.time === time);
      if (exact !== undefined) return { match: "exact", options: [exact] };
      const near = this.#nearest(free, time);
      return near.length > 0 ? { match: "other_time", options: near } : this.#afterwards(tenantId, service, days.to, refused);
    }
    const { between } = read;
    const fitting = between === undefined ? free : free.filter((option) => option.time >= between.from && option.time < between.to);
    if (fitting.length > 0) return { match: "free", options: varied(fitting) };
    return free.length > 0 ? { match: "other_time", options: varied(free) } : this.#afterwards(tenantId, service, days.to, refused);
  }

  /** What to offer when somebody took the time that was being booked. */
  async instead(tenantId: TenantId, service: string, startsAt: string): Promise<TimeOption[]> {
    const { date, time } = this.local(startsAt);
    const sameDay = this.#nearest(await this.#free(tenantId, service, date, date), time);
    return sameDay.length > 0 ? sameDay : (await this.#afterwards(tenantId, service, date, new Set())).options;
  }

  async #afterwards(tenantId: TenantId, service: string, day: LocalDate, refused: ReadonlySet<string>): Promise<FoundTimes> {
    const next = (await this.#free(tenantId, service, addDays(day, 1), addDays(day, LOOK_AHEAD_DAYS))).filter(({ startsAt }) => !refused.has(startsAt));
    return next.length > 0 ? { match: "other_time", options: varied(next) } : { match: "none", options: [] };
  }

  #nearest(options: readonly TimeOption[], time: LocalTime): TimeOption[] {
    const away = (option: TimeOption): number => Math.abs(minutesOf(option.time) - minutesOf(time));
    return options
      .toSorted((a, b) => away(a) - away(b) || a.startsAt.localeCompare(b.startsAt))
      .slice(0, 2)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  async #free(tenantId: TenantId, service: string, from: LocalDate, to: LocalDate): Promise<TimeOption[]> {
    const slots: Slot[] = await this.#deps.calendar.findSlots(tenantId, { service, from: this.#startOf(from), to: this.#startOf(addDays(to, 1)) });
    return slots.map(({ startsAt }) => ({ startsAt, ...this.local(startsAt) }));
  }

  /** Somewhere, midnight is the hour that the change of clock skips. */
  #startOf(date: LocalDate): string {
    const first = ["00:00", "00:30", "01:00"].map((time) => fromLocal({ date, time }, this.#deps.timeZone)).find((instant) => instant !== undefined);
    return (first ?? new Date(`${date}T00:00:00Z`)).toISOString();
  }
}
