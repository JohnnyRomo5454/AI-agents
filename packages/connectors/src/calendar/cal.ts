/*
 * Cal.com, API v2. Which times are free is what Cal.com answers, narrowed by the rules of the business; the
 * margin between visits is also checked against its bookings.
 *
 * API: https://cal.com/docs/api-reference/v2 [VERIFICAR: the pages could not be opened from the build environment].
 * To verify against a real account: the versions of the headers, the shape of /slots, that `metadata` stays on a
 * rescheduled booking, that `bookingUidToReschedule` frees its own time, that the email of an attendee can be left
 * out, and that the list without a status brings cancelled bookings too.
 */
import { createHash } from "node:crypto";
import { AppError, type Booking, type CalendarPort, type Clock, type Slot, type TenantId, type Timestamp } from "@ai-agents/contracts";
import type { Random } from "@ai-agents/core";
import { z } from "zod";
import type { Coordinator } from "../coordinator.ts";
import { call, type CallOptions } from "../http/request.ts";
import type { AccessSession } from "../oauth/session.ts";
import { newCode } from "./code.ts";
import { emailKey, freeSlots, phoneKey, serviceOf, type CalendarRules } from "./rules.ts";

export interface CalCalendarOptions extends CallOptions {
  rules: Readonly<Record<string, CalendarRules>>;
  /** The event type of Cal.com that stands for each service, by the name of the service. */
  eventTypes: (tenantId: TenantId) => Readonly<Record<string, number>> | Promise<Readonly<Record<string, number>>>;
  access: AccessSession;
  /** Cal.com takes no key for a move, so what was moved is remembered here. */
  coordinator: Coordinator;
  clock: Clock;
  random: Random;
}

const API = "https://api.cal.com/v2";
const SLOTS_VERSION = "2024-09-04";
const BOOKINGS_VERSION = "2024-08-13";
const PAGE = 100;

const bookingSchema = z.object({
  uid: z.string(),
  eventTypeId: z.number(),
  status: z.string(),
  start: z.string(),
  end: z.string(),
  attendees: z.array(z.object({ name: z.string(), email: z.string().nullish(), phoneNumber: z.string().nullish() })).default([]),
  metadata: z.record(z.string(), z.string()).default({}),
});
type CalBooking = z.infer<typeof bookingSchema>;
const bookingsSchema = z.object({ data: z.array(bookingSchema) });
const oneSchema = z.object({ data: bookingSchema });
const slotsSchema = z.object({ data: z.record(z.string(), z.array(z.object({ start: z.string() }))) });

const hash = (value: string): string => createHash("sha256").update(value).digest("hex").slice(0, 32);
const isLive = ({ status }: CalBooking): boolean => status !== "cancelled" && status !== "rejected";
/** Longest value of a metadata field. */
const fit = (value: string): string => value.slice(0, 500);

export class CalCalendar implements CalendarPort {
  readonly name = "cal";
  readonly #options: CalCalendarOptions;

  constructor(options: CalCalendarOptions) {
    this.#options = options;
  }

  async findSlots(tenantId: TenantId, { service, from, to }: { service: string; from: Timestamp; to: Timestamp }): Promise<Slot[]> {
    return this.#free(tenantId, service, new Date(from), new Date(to), await this.#all(tenantId));
  }

  /**
   * The key goes in the metadata of the booking, so a request that is repeated, even after a deadline, finds what
   * it did. Cal.com does not give one time to two, so of two that arrive together only one gets it.
   */
  async book(tenantId: TenantId, input: Omit<Booking, "id" | "status">, idempotencyKey: string): Promise<Booking> {
    const eventTypeId = await this.#eventType(tenantId, input.service);
    const key = hash(`${tenantId}\n${idempotencyKey}`);
    const known = (all: readonly CalBooking[]): CalBooking | undefined => all.find(({ metadata }) => metadata.aiKey === key);
    const all = await this.#all(tenantId);
    const done = known(all);
    if (done !== undefined) return this.#booking(tenantId, done);

    const start = new Date(input.startsAt);
    if (Number.isNaN(start.getTime())) throw new AppError("invalid_input", "That is not a time");
    const [slot] = await this.#free(tenantId, input.service, start, new Date(start.getTime() + 1), all);
    if (slot === undefined) return this.#lost(tenantId, known);

    const code = await newCode(this.#options.random, async (one) => all.some(({ metadata }) => metadata.aiCode === one));
    const { customerName, customerPhone, customerEmail, notes } = input;
    const rules = this.#options.rules[tenantId];
    const request = {
      start: slot.startsAt,
      eventTypeId,
      attendee: {
        name: customerName,
        timeZone: rules?.timeZone ?? "UTC",
        ...(customerEmail === undefined ? {} : { email: customerEmail }),
        ...(customerPhone === undefined ? {} : { phoneNumber: `+${customerPhone.replace(/\D/g, "")}` }),
      },
      metadata: {
        aiKey: key,
        aiCode: code,
        ...(customerPhone === undefined ? {} : { aiPhone: customerPhone }),
        ...(customerEmail === undefined ? {} : { aiEmail: customerEmail }),
        ...(notes === undefined ? {} : { aiNotes: fit(notes) }),
      },
    };
    try {
      return await this.#booking(tenantId, oneSchema.parse(await this.#send(tenantId, "POST", "/bookings", BOOKINGS_VERSION, request)).data);
    } catch (error) {
      if (!(error instanceof AppError && (error.code === "conflict" || error.code === "invalid_input"))) throw error;
      // Refused: either the same request got there first, or somebody else has the time.
      const fresh = await this.#all(tenantId);
      const mine = known(fresh);
      if (mine !== undefined) return this.#booking(tenantId, mine);
      if ((await this.#free(tenantId, input.service, start, new Date(start.getTime() + 1), fresh)).length === 0) throw new AppError("conflict", "That time is not free", { cause: error });
      throw error;
    }
  }

  async reschedule(tenantId: TenantId, bookingId: string, to: Slot, idempotencyKey: string): Promise<Booking> {
    const all = await this.#all(tenantId);
    const booking = this.#get(all, bookingId);
    const move = `cal-move:${hash(idempotencyKey)}`;
    // Also when the visit has moved again since: an old request that arrives late changes nothing.
    if (await this.#options.coordinator.isDone(tenantId, move)) return this.#booking(tenantId, booking);
    const start = new Date(to.startsAt);
    if (Number.isNaN(start.getTime())) throw new AppError("invalid_input", "That is not a time");
    if (!isLive(booking)) throw new AppError("conflict", "That visit is cancelled");
    // Already there: it moved, and the answer got lost on the way.
    if (Date.parse(booking.start) === start.getTime()) return this.#booking(tenantId, booking);
    const service = await this.#serviceOfType(tenantId, booking.eventTypeId);
    const [slot] = await this.#free(tenantId, service, start, new Date(start.getTime() + 1), all, booking.uid);
    if (slot === undefined) throw new AppError("conflict", "That time is not free");
    const moved = await this.#send(tenantId, "POST", `/bookings/${booking.uid}/reschedule`, BOOKINGS_VERSION, { start: slot.startsAt, reschedulingReason: "Asked by the customer" });
    await this.#options.coordinator.markDone(tenantId, move);
    return this.#booking(tenantId, oneSchema.parse(moved).data);
  }

  async cancel(tenantId: TenantId, bookingId: string): Promise<Booking> {
    const booking = this.#get(await this.#all(tenantId), bookingId);
    if (!isLive(booking)) return this.#booking(tenantId, booking);
    const cancelled = await this.#send(tenantId, "POST", `/bookings/${booking.uid}/cancel`, BOOKINGS_VERSION, { cancellationReason: "Asked by the customer" });
    return this.#booking(tenantId, oneSchema.parse(cancelled).data);
  }

  async findBookings(tenantId: TenantId, { phone, email }: { phone?: string; email?: string }): Promise<Booking[]> {
    if (phoneKey(phone) === "" && emailKey(email) === "") return [];
    const all = (await this.#all(tenantId)).filter(({ metadata }) => metadata.aiCode !== undefined);
    const codes = [...new Set(all.map(({ metadata }) => metadata.aiCode ?? ""))];
    const found = await Promise.all(codes.map((code) => this.#booking(tenantId, this.#get(all, code))));
    return found
      .filter(
        (booking) =>
          (phoneKey(phone) === "" || phoneKey(booking.customerPhone) === phoneKey(phone)) && (emailKey(email) === "" || emailKey(booking.customerEmail) === emailKey(email)),
      )
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  #send(tenantId: TenantId, method: "GET" | "POST", path: string, version: string, body?: unknown): Promise<unknown> {
    return this.#options.access.use(tenantId, (token) =>
      call(
        {
          method,
          url: `${API}${path}`,
          headers: { authorization: `Bearer ${token}`, "cal-api-version": version, ...(body === undefined ? {} : { "content-type": "application/json" }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        this.#options,
      ),
    );
  }

  /** Every booking of the event types of the business. */
  async #all(tenantId: TenantId): Promise<CalBooking[]> {
    const eventTypeIds = Object.values(await this.#options.eventTypes(tenantId)).join(",");
    if (eventTypeIds === "") return [];
    const all: CalBooking[] = [];
    for (let skip = 0; ; skip += PAGE) {
      const query = new URLSearchParams({ eventTypeIds, take: String(PAGE), skip: String(skip) });
      const { data } = bookingsSchema.parse(await this.#send(tenantId, "GET", `/bookings?${query.toString()}`, BOOKINGS_VERSION));
      all.push(...data);
      if (data.length < PAGE) return all;
    }
  }

  async #eventType(tenantId: TenantId, service: string): Promise<number> {
    const found = serviceOf(this.#options.rules[tenantId], service).service;
    const eventType = (await this.#options.eventTypes(tenantId))[found];
    if (eventType === undefined) throw new AppError("not_found", "Nobody gives that service");
    return eventType;
  }

  async #serviceOfType(tenantId: TenantId, eventTypeId: number): Promise<string> {
    const found = Object.entries(await this.#options.eventTypes(tenantId)).find(([, id]) => id === eventTypeId);
    if (found === undefined) throw new AppError("not_found", "There is no such visit");
    return found[0];
  }

  async #free(tenantId: TenantId, service: string, from: Date, to: Date, all: readonly CalBooking[], moving?: string): Promise<Slot[]> {
    const eventTypeId = await this.#eventType(tenantId, service);
    const { rules, minutes } = serviceOf(this.#options.rules[tenantId], service);
    const busy = all.filter((one) => isLive(one) && one.uid !== moving).map((one) => ({ from: Date.parse(one.start), to: Date.parse(one.end) }));
    const offered = freeSlots({ rules, minutes, from, to, now: this.#options.clock.now(), busy });
    const [first] = offered;
    const last = offered.at(-1);
    if (first === undefined || last === undefined) return [];
    const query = new URLSearchParams({
      eventTypeId: String(eventTypeId),
      start: first.startsAt,
      end: last.endsAt,
      ...(moving === undefined ? {} : { bookingUidToReschedule: moving }),
    });
    const { data } = slotsSchema.parse(await this.#send(tenantId, "GET", `/slots?${query.toString()}`, SLOTS_VERSION));
    const free = new Set(Object.values(data).flatMap((day) => day.map(({ start }) => Date.parse(start))));
    return offered.filter(({ startsAt }) => free.has(Date.parse(startsAt)));
  }

  #get(all: readonly CalBooking[], bookingId: string): CalBooking {
    const found = all.filter(({ metadata }) => metadata.aiCode === bookingId);
    // A moved visit leaves the old one cancelled, with the same number.
    const booking = found.find(isLive) ?? found.at(-1);
    if (booking === undefined) throw new AppError("not_found", "There is no such visit");
    return booking;
  }

  /** The time is not there. The same request may have taken it a moment ago. */
  async #lost(tenantId: TenantId, known: (all: readonly CalBooking[]) => CalBooking | undefined): Promise<Booking> {
    const mine = known(await this.#all(tenantId));
    if (mine === undefined) throw new AppError("conflict", "That time is not free");
    return this.#booking(tenantId, mine);
  }

  async #booking(tenantId: TenantId, booking: CalBooking): Promise<Booking> {
    const { aiCode, aiPhone, aiEmail, aiNotes } = booking.metadata;
    const customerName = booking.attendees[0]?.name;
    if (aiCode === undefined || customerName === undefined) throw new AppError("unavailable", "A booking of the calendar was not made by this assistant");
    return {
      id: aiCode,
      service: await this.#serviceOfType(tenantId, booking.eventTypeId),
      customerName,
      ...(aiPhone === undefined ? {} : { customerPhone: aiPhone }),
      ...(aiEmail === undefined ? {} : { customerEmail: aiEmail }),
      ...(aiNotes === undefined ? {} : { notes: aiNotes }),
      startsAt: new Date(booking.start).toISOString(),
      endsAt: new Date(booking.end).toISOString(),
      status: isLive(booking) ? "confirmed" : "cancelled",
    };
  }
}
