import { AppError, type Booking, type CalendarPort, type Clock, type Slot, type TenantId, type Timestamp } from "@ai-agents/contracts";
import type { Random } from "@ai-agents/core";
import { emailKey, freeSlots, phoneKey, serviceOf, type CalendarRules } from "./calendar/rules.ts";

export interface MemoryCalendarOptions {
  rules: Readonly<Record<string, CalendarRules>>;
  clock: Clock;
  random: Random;
}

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

  #minutes(tenantId: TenantId, service: string): { rules: CalendarRules; minutes: number } {
    return serviceOf(this.#options.rules[tenantId], service);
  }

  /** The slot, if it is free right now. No wait between looking and taking it. */
  #take(tenantId: TenantId, service: string, { startsAt }: Pick<Slot, "startsAt">, moving?: string): Slot {
    const start = new Date(startsAt);
    if (Number.isNaN(start.getTime())) throw new AppError("invalid_input", "That is not a time");
    const slot = this.#free(tenantId, service, start, new Date(start.getTime() + 1), moving)[0];
    if (slot === undefined) throw new AppError("conflict", "That time is not free");
    return slot;
  }

  #free(tenantId: TenantId, service: string, from: Date, to: Date, except?: string): Slot[] {
    const busy = this.#of(tenantId)
      .filter(({ id, status }) => status === "confirmed" && id !== except)
      .map(({ startsAt, endsAt }) => ({ from: Date.parse(startsAt), to: Date.parse(endsAt) }));
    return freeSlots({ ...this.#minutes(tenantId, service), from, to, now: this.#options.clock.now(), busy });
  }
}
