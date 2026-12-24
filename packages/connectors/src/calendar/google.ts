/*
 * Google Calendar v3. The hours and the services are the rules of the business, in code; what is taken comes from
 * the events of its calendar, whoever made them.
 *
 * API: https://developers.google.com/workspace/calendar/api/v3/reference/events and the types of the official package
 * `googleapis` 191.0.0. A repeated id answers 409 (https://developers.google.com/workspace/calendar/api/guides/errors),
 * although Google does not promise to notice it when both arrive at the same moment.
 * To try with a real account: that a list right after an insert already contains it.
 */
import { createHash } from "node:crypto";
import { AppError, type Booking, type CalendarPort, type Clock, type Slot, type TenantId, type Timestamp } from "@ai-agents/contracts";
import { fromLocal, type Random } from "@ai-agents/core";
import { z } from "zod";
import { call, type CallOptions } from "../http/request.ts";
import type { AccessSession } from "../oauth/session.ts";
import { newCode } from "./code.ts";
import { emailKey, freeSlots, MINUTE, phoneKey, serviceOf, type CalendarRules, type Interval } from "./rules.ts";

export interface GoogleCalendarOptions extends CallOptions {
  rules: Readonly<Record<string, CalendarRules>>;
  /** Which calendar of each business takes the visits. */
  calendarId: (tenantId: TenantId) => string | Promise<string>;
  access: AccessSession;
  clock: Clock;
  random: Random;
}

const API = "https://www.googleapis.com/calendar/v3";

const moment = z.object({ dateTime: z.string().optional(), date: z.string().optional() });
const eventSchema = z.object({
  id: z.string(),
  status: z.string().optional(),
  transparency: z.string().optional(),
  created: z.string().optional(),
  start: moment.optional(),
  end: moment.optional(),
  extendedProperties: z.object({ private: z.record(z.string(), z.string()).optional() }).optional(),
});
type Event = z.infer<typeof eventSchema>;
const pageSchema = z.object({ items: z.array(eventSchema).default([]), nextPageToken: z.string().optional() });

const hash = (value: string): string => createHash("sha256").update(value).digest("hex");
const properties = (event: Event): Record<string, string> => event.extendedProperties?.private ?? {};
const blocks = (event: Event): boolean => event.status !== "cancelled" && event.transparency !== "transparent";
/** Which of two events claimed a time first, the same seen from any process: the server stamps them. */
const cameBefore = (one: Event, other: Event): boolean => (one.created ?? "") < (other.created ?? "") || (one.created === other.created && one.id < other.id);
/** Longest value of a private property. */
const fit = (value: string): string => value.slice(0, 1000);

export class GoogleCalendar implements CalendarPort {
  readonly name = "google";
  readonly #options: GoogleCalendarOptions;

  constructor(options: GoogleCalendarOptions) {
    this.#options = options;
  }

  async findSlots(tenantId: TenantId, { service, from, to }: { service: string; from: Timestamp; to: Timestamp }): Promise<Slot[]> {
    return this.#free(tenantId, service, new Date(from), new Date(to));
  }

  /**
   * The id of the event comes from the key, so the same booking cannot be made twice, not even by two processes.
   * Google has no "insert if free": after inserting, whoever came second for the same time takes theirs back.
   */
  async book(tenantId: TenantId, input: Omit<Booking, "id" | "status">, idempotencyKey: string): Promise<Booking> {
    const { service } = serviceOf(this.#options.rules[tenantId], input.service);
    const eventId = `aa${hash(`${tenantId}\n${idempotencyKey}`).slice(0, 40)}`;
    const known = await this.#event(tenantId, eventId);
    if (known !== undefined) return this.#settle(tenantId, known);

    const start = new Date(input.startsAt);
    if (Number.isNaN(start.getTime())) throw new AppError("invalid_input", "That is not a time");
    const [slot] = await this.#free(tenantId, service, start, new Date(start.getTime() + 1));
    // The time may look taken because the same request, sent twice, got there first.
    if (slot === undefined) return this.#settle(tenantId, await this.#event(tenantId, eventId));

    const code = await newCode(this.#options.random, async (one) => (await this.#byCode(tenantId, one)) !== undefined);
    const { customerName, customerPhone, customerEmail, notes } = input;
    const event = {
      id: eventId,
      summary: `${service}: ${customerName}`,
      description: [customerPhone, customerEmail, notes].filter(Boolean).join("\n"),
      start: { dateTime: slot.startsAt },
      end: { dateTime: slot.endsAt },
      extendedProperties: {
        private: {
          aiAgents: "1",
          tenant: tenantId,
          code,
          service: input.service,
          customerName: fit(customerName),
          ...(customerPhone === undefined ? {} : { customerPhone, phoneKey: phoneKey(customerPhone) }),
          ...(customerEmail === undefined ? {} : { customerEmail, emailKey: emailKey(customerEmail) }),
          ...(notes === undefined ? {} : { notes: fit(notes) }),
        },
      },
    };
    try {
      return await this.#settle(tenantId, eventSchema.parse(await this.#send(tenantId, "POST", "", event)));
    } catch (error) {
      if (!(error instanceof AppError && error.code === "conflict")) throw error;
      return this.#settle(tenantId, await this.#event(tenantId, eventId));
    }
  }

  async reschedule(tenantId: TenantId, bookingId: string, to: Slot, idempotencyKey: string): Promise<Booking> {
    const event = await this.#get(tenantId, bookingId);
    const before = properties(event);
    const move = hash(idempotencyKey).slice(0, 16);
    const moves = (before.moves ?? "").split(" ").filter(Boolean);
    if (moves.includes(move)) return this.#booking(event);
    if (before.status === "cancelled") throw new AppError("conflict", "That visit is cancelled");

    const start = new Date(to.startsAt);
    if (Number.isNaN(start.getTime())) throw new AppError("invalid_input", "That is not a time");
    const [slot] = await this.#free(tenantId, before.service ?? "", start, new Date(start.getTime() + 1), event.id);
    if (slot === undefined) throw new AppError("conflict", "That time is not free");
    const moved = eventSchema.parse(
      await this.#send(tenantId, "PATCH", `/${event.id}`, {
        start: { dateTime: slot.startsAt },
        end: { dateTime: slot.endsAt },
        extendedProperties: { private: { ...before, moves: [...moves.slice(-9), move].join(" ") } },
      }),
    );
    // Somebody took the time while it was moving: back to where it was.
    if ((await this.#overlapping(tenantId, moved)).length > 0) {
      await this.#send(tenantId, "PATCH", `/${event.id}`, { start: event.start, end: event.end, extendedProperties: { private: before } });
      throw new AppError("conflict", "That time is not free");
    }
    return this.#booking(moved);
  }

  /** The event stays on the calendar, marked and without taking time, so the business sees what was cancelled. */
  async cancel(tenantId: TenantId, bookingId: string): Promise<Booking> {
    const event = await this.#get(tenantId, bookingId);
    const before = properties(event);
    if (before.status === "cancelled") return this.#booking(event);
    const cancelled = await this.#send(tenantId, "PATCH", `/${event.id}`, {
      summary: `Cancelled: ${before.service ?? ""}: ${before.customerName ?? ""}`,
      transparency: "transparent",
      extendedProperties: { private: { ...before, status: "cancelled" } },
    });
    return this.#booking(eventSchema.parse(cancelled));
  }

  async findBookings(tenantId: TenantId, { phone, email }: { phone?: string; email?: string }): Promise<Booking[]> {
    const wanted = [...(phoneKey(phone) === "" ? [] : [`phoneKey=${phoneKey(phone)}`]), ...(emailKey(email) === "" ? [] : [`emailKey=${emailKey(email)}`])];
    if (wanted.length === 0) return [];
    const events = await this.#list(tenantId, {}, wanted);
    return events.map((event) => this.#booking(event)).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  async #send(tenantId: TenantId, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<unknown> {
    const calendar = encodeURIComponent(await this.#options.calendarId(tenantId));
    return this.#options.access.use(tenantId, (token) =>
      call(
        {
          method,
          url: `${API}/calendars/${calendar}/events${path}`,
          headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        this.#options,
      ),
    );
  }

  async #event(tenantId: TenantId, eventId: string): Promise<Event | undefined> {
    try {
      return eventSchema.parse(await this.#send(tenantId, "GET", `/${eventId}`));
    } catch (error) {
      if (error instanceof AppError && error.code === "not_found") return undefined;
      throw error;
    }
  }

  /** Every event of a range, or, with `own`, only the visits that we made and that have those properties. */
  async #list(tenantId: TenantId, range: { from?: number; to?: number }, own?: readonly string[]): Promise<Event[]> {
    const query = new URLSearchParams({ singleEvents: "true", showDeleted: "false", maxResults: "2500" });
    if (range.from !== undefined) query.set("timeMin", new Date(range.from).toISOString());
    if (range.to !== undefined) query.set("timeMax", new Date(range.to).toISOString());
    for (const property of own === undefined ? [] : ["aiAgents=1", `tenant=${tenantId}`, ...own]) query.append("privateExtendedProperty", property);
    const events: Event[] = [];
    for (let page: string | undefined = ""; page !== undefined; ) {
      if (page !== "") query.set("pageToken", page);
      const found = pageSchema.parse(await this.#send(tenantId, "GET", `?${query.toString()}`));
      events.push(...found.items);
      page = found.nextPageToken;
    }
    return events;
  }

  async #byCode(tenantId: TenantId, code: string): Promise<Event | undefined> {
    return (await this.#list(tenantId, {}, [`code=${code}`]))[0];
  }

  async #get(tenantId: TenantId, bookingId: string): Promise<Event> {
    const event = /^\d{6}$/.test(bookingId) ? await this.#byCode(tenantId, bookingId) : undefined;
    if (event === undefined) throw new AppError("not_found", "There is no such visit");
    return event;
  }

  /** When an event happens. A whole day, such as a holiday, is read in the zone of the business. */
  #interval(tenantId: TenantId, event: Event): Interval | undefined {
    const zone = this.#options.rules[tenantId]?.timeZone ?? "UTC";
    const at = (value: z.infer<typeof moment> | undefined): number =>
      value?.dateTime !== undefined ? Date.parse(value.dateTime) : (value?.date === undefined ? undefined : fromLocal({ date: value.date, time: "00:00" }, zone)?.getTime()) ?? Number.NaN;
    const interval = { from: at(event.start), to: at(event.end) };
    return Number.isNaN(interval.from) || Number.isNaN(interval.to) ? undefined : interval;
  }

  async #busy(tenantId: TenantId, from: number, to: number, except?: string): Promise<{ event: Event; interval: Interval }[]> {
    const events = await this.#list(tenantId, { from, to });
    return events.flatMap((event) => {
      const interval = this.#interval(tenantId, event);
      return event.id === except || !blocks(event) || interval === undefined ? [] : [{ event, interval }];
    });
  }

  async #free(tenantId: TenantId, service: string, from: Date, to: Date, except?: string): Promise<Slot[]> {
    const { rules, minutes } = serviceOf(this.#options.rules[tenantId], service);
    const now = this.#options.clock.now();
    const first = Math.max(from.getTime(), now.getTime());
    const last = Math.min(to.getTime(), now.getTime() + rules.horizonDays * 24 * 60 * MINUTE);
    if (!(first < last)) return [];
    const margin = rules.marginMinutes * MINUTE;
    const busy = await this.#busy(tenantId, first - margin, last + minutes * MINUTE + margin, except);
    return freeSlots({ rules, minutes, from, to, now, busy: busy.map(({ interval }) => interval) });
  }

  /** What is closer to this event than the margin allows. */
  async #overlapping(tenantId: TenantId, event: Event): Promise<Event[]> {
    const margin = (this.#options.rules[tenantId]?.marginMinutes ?? 0) * MINUTE;
    const own = this.#interval(tenantId, event);
    if (own === undefined) return [];
    const found = await this.#busy(tenantId, own.from - margin, own.to + margin, event.id);
    return found.filter(({ interval }) => own.from < interval.to + margin && own.to > interval.from - margin).map(({ event: other }) => other);
  }

  /** A new event is only a booking once nobody who came before has its time. */
  async #settle(tenantId: TenantId, event: Event | undefined): Promise<Booking> {
    const taken = new AppError("conflict", "That time is not free");
    // Deleted: it lost the time before, so asking again with the same key gets the same answer.
    if (event === undefined || event.status === "cancelled") throw taken;
    if (properties(event).settled === "1") return this.#booking(event);
    if ((await this.#overlapping(tenantId, event)).some((other) => cameBefore(other, event))) {
      await this.#send(tenantId, "DELETE", `/${event.id}`);
      throw taken;
    }
    const settled = await this.#send(tenantId, "PATCH", `/${event.id}`, { extendedProperties: { private: { ...properties(event), settled: "1" } } });
    return this.#booking(eventSchema.parse(settled));
  }

  #booking(event: Event): Booking {
    const { code, service, customerName, customerPhone, customerEmail, notes, status } = properties(event);
    const start = event.start?.dateTime;
    const end = event.end?.dateTime;
    if (code === undefined || service === undefined || customerName === undefined || start === undefined || end === undefined) {
      throw new AppError("unavailable", "A visit of the calendar cannot be read: somebody may have edited it");
    }
    return {
      id: code,
      service,
      customerName,
      ...(customerPhone === undefined ? {} : { customerPhone }),
      ...(customerEmail === undefined ? {} : { customerEmail }),
      ...(notes === undefined ? {} : { notes }),
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(end).toISOString(),
      status: status === "cancelled" ? "cancelled" : "confirmed",
    };
  }
}
