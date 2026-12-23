import { AppError, type Booking, type CalendarPort, type Clock, type Slot, type TenantId, type Timestamp } from "@ai-agents/contracts";
import { addDays, fold, fromLocal, toLocal, weekdayOf, type LocalDate, type LocalTime, type Random } from "@ai-agents/core";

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

export interface MemoryCalendarOptions {
  rules: Readonly<Record<string, CalendarRules>>;
  clock: Clock;
  random: Random;
}

const MINUTE = 60_000;
const minutesOf = (time: LocalTime): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const timeOf = (minutes: number): LocalTime => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
/** With or without the country code. */
const phoneKey = (phone: string | undefined): string => (phone ?? "").replace(/\D/g, "").slice(-10);
const emailKey = (email: string | undefined): string => (email ?? "").trim().toLowerCase();

/** A calendar with the rules of a real one. Every change happens in one step, so two people never get the same time. */
export class MemoryCalendar implements CalendarPort {
  readonly name = "memory";
  readonly #options: MemoryCalendarOptions;
  readonly #bookings = new Map<string, Booking[]>();
  /** What each idempotency key did. */
  readonly #done = new Map<string, Booking>();

  constructor(options: MemoryCalendarOptions) {
    this.#options = options;
  }

  async findSlots(tenantId: TenantId, { service, from, to }: { service: string; from: Timestamp; to: Timestamp }): Promise<Slot[]> {
    return this.#free(tenantId, service, new Date(from), new Date(to));
  }

  async book(tenantId: TenantId, input: Omit<Booking, "id" | "status">, idempotencyKey: string): Promise<Booking> {
    const key = `${tenantId} book ${idempotencyKey}`;
    const known = this.#done.get(key);
    if (known !== undefined) return structuredClone(known);
    const slot = this.#take(tenantId, input.service, input);
    const booking: Booking = { ...structuredClone(input), ...slot, id: this.#newId(tenantId), status: "confirmed" };
    this.#of(tenantId).push(booking);
    return this.#remember(key, booking);
  }

  async reschedule(tenantId: TenantId, bookingId: string, to: Slot, idempotencyKey: string): Promise<Booking> {
    const key = `${tenantId} move ${idempotencyKey}`;
    const known = this.#done.get(key);
    if (known !== undefined) return structuredClone(known);
    const booking = this.#get(tenantId, bookingId);
    if (booking.status === "cancelled") throw new AppError("conflict", "That visit is cancelled");
    Object.assign(booking, this.#take(tenantId, booking.service, to, bookingId));
    return this.#remember(key, booking);
  }

  async cancel(tenantId: TenantId, bookingId: string): Promise<Booking> {
    const booking = this.#get(tenantId, bookingId);
    booking.status = "cancelled";
    return structuredClone(booking);
  }

  async findBookings(tenantId: TenantId, { phone, email }: { phone?: string; email?: string }): Promise<Booking[]> {
    if (phoneKey(phone) === "" && emailKey(email) === "") return [];
    return this.bookings(tenantId).filter(
      (booking) =>
        (phoneKey(phone) === "" || phoneKey(booking.customerPhone) === phoneKey(phone)) &&
        (emailKey(email) === "" || emailKey(booking.customerEmail) === emailKey(email)),
    );
  }

  /** Everything that is booked, in order. To see it, in a demo or in a test. */
  bookings(tenantId: TenantId): Booking[] {
    return structuredClone(this.#of(tenantId)).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  #of(tenantId: TenantId): Booking[] {
    const known = this.#bookings.get(tenantId) ?? [];
    this.#bookings.set(tenantId, known);
    return known;
  }

  #get(tenantId: TenantId, id: string): Booking {
    const booking = this.#of(tenantId).find((one) => one.id === id);
    if (booking === undefined) throw new AppError("not_found", "There is no such visit");
    return booking;
  }

  #remember(key: string, booking: Booking): Booking {
    this.#done.set(key, structuredClone(booking));
    return structuredClone(booking);
  }

  /** Six digits: easy to say, and hard to guess with the few tries that a caller has. */
  #newId(tenantId: TenantId): string {
    for (;;) {
      const id = String(Math.floor(this.#options.random() * 900_000) + 100_000);
      if (!this.#of(tenantId).some((one) => one.id === id)) return id;
    }
  }

  #rules(tenantId: TenantId, service: string): { rules: CalendarRules; minutes: number } {
    const rules = this.#options.rules[tenantId];
    const found = Object.entries(rules?.services ?? {}).find(([name]) => fold(name) === fold(service));
    if (rules === undefined || found === undefined) throw new AppError("not_found", "Nobody gives that service");
    return { rules, minutes: found[1] };
  }

  /** The slot, if it is free right now. No wait between looking and taking it. */
  #take(tenantId: TenantId, service: string, { startsAt }: Pick<Slot, "startsAt">, moving?: string): Slot {
    const start = new Date(startsAt);
    if (Number.isNaN(start.getTime())) throw new AppError("invalid_input", "That is not a time");
    const slot = this.#free(tenantId, service, start, new Date(start.getTime() + 1), moving)[0];
    if (slot === undefined) throw new AppError("conflict", "That time is not free");
    return slot;
  }

  /** The ones that start from `from`, and before `to`. */
  #free(tenantId: TenantId, service: string, from: Date, to: Date, except?: string): Slot[] {
    const { rules, minutes } = this.#rules(tenantId, service);
    const now = this.#options.clock.now().getTime();
    const first = Math.max(from.getTime(), now + rules.noticeMinutes * MINUTE);
    const last = Math.min(to.getTime(), now + rules.horizonDays * 24 * 60 * MINUTE);
    if (!(first < last)) return [];
    const margin = rules.marginMinutes * MINUTE;
    const taken = this.#of(tenantId)
      .filter(({ id, status }) => status === "confirmed" && id !== except)
      .map(({ startsAt, endsAt }) => ({ from: Date.parse(startsAt) - margin, to: Date.parse(endsAt) + margin }));

    const slots: Slot[] = [];
    const end = toLocal(new Date(last), rules.timeZone).date;
    for (let day = toLocal(new Date(first), rules.timeZone).date; day <= end; day = addDays(day, 1)) {
      for (const start of this.#startsOf(day, rules, minutes)) {
        const finish = start + minutes * MINUTE;
        if (start < first || start >= last || taken.some((one) => start < one.to && finish > one.from)) continue;
        slots.push({ startsAt: new Date(start).toISOString(), endsAt: new Date(finish).toISOString() });
      }
    }
    return slots;
  }

  /** Instants at which a visit of that length could start that day, if nothing was booked. */
  #startsOf(day: LocalDate, { timeZone, hours, specialDays = {}, lastStart = "24:00", stepMinutes }: CalendarRules, minutes: number): number[] {
    const open = specialDays[day] ?? specialDays[`*${day.slice(4)}`] ?? hours[weekdayOf(day)] ?? [];
    const instantOf = (time: LocalTime): number | undefined =>
      (time === "24:00" ? fromLocal({ date: addDays(day, 1), time: "00:00" }, timeZone) : fromLocal({ date: day, time }, timeZone))?.getTime();
    const starts = open.flatMap(({ from, to }) => {
      const close = instantOf(to);
      const found: number[] = [];
      for (let minute = minutesOf(from); minute < minutesOf(to) && minute <= minutesOf(lastStart); minute += stepMinutes) {
        // Undefined in the hour that the spring change skips. The visit lasts the same, also when the clock changes in the middle.
        const start = instantOf(timeOf(minute));
        if (start !== undefined && close !== undefined && start + minutes * MINUTE <= close) found.push(start);
      }
      return found;
    });
    return starts.sort((a, b) => a - b);
  }
}
