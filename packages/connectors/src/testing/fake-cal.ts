/*
 * The part of the Cal.com API v2 that the adapter uses, in memory. It decides what is free, as Cal.com does.
 * Built by hand, following https://cal.com/docs/api-reference/v2 [VERIFICAR: the page was not opened, and nothing was
 * recorded from the real service]. */
import type { Clock } from "@ai-agents/contracts";
import { freeSlots, type CalendarRules } from "../calendar/rules.ts";
import { fakeServer, type FakeAnswer, type FakeServer } from "./fake-http.ts";

export interface FakeCalBooking {
  uid: string;
  eventTypeId: number;
  status: "accepted" | "cancelled";
  start: string;
  end: string;
  attendees: { name: string; email?: string; phoneNumber?: string }[];
  metadata: Record<string, string>;
}

export interface FakeCalAccount {
  apiKey: string;
  rules: CalendarRules;
  /** Event type of each service. */
  eventTypes: Readonly<Record<string, number>>;
}

export interface FakeCal extends FakeServer {
  bookings: (apiKey: string) => FakeCalBooking[];
  /** A time that another calendar connected to the account has taken. */
  block: (apiKey: string, from: string, to: string) => void;
  /** Keys that the account accepts. */
  keys: Set<string>;
}

export function fakeCal(accounts: readonly FakeCalAccount[], clock: Clock): FakeCal {
  const state = new Map(accounts.map((account) => [account.apiKey, { account, bookings: [] as FakeCalBooking[], blocked: [] as { from: number; to: number }[] }]));
  const keys = new Set(accounts.map(({ apiKey }) => apiKey));
  let next = 0;
  const refused = (status: number, message: string): FakeAnswer => ({ status, body: { status: "error", error: { message } } });

  const server = fakeServer(async ({ method, url, headers, body }) => {
    const key = headers.authorization?.replace("Bearer ", "") ?? "";
    const own = state.get(key);
    if (url.host !== "api.cal.com") return refused(404, "Not found");
    if (own === undefined || !keys.has(key)) return refused(401, "Invalid access token");
    const { account, bookings, blocked } = own;
    const sent = JSON.parse(body === "" ? "{}" : body) as { start: string; eventTypeId: number; attendee: FakeCalBooking["attendees"][number]; metadata: Record<string, string> };
    await new Promise((resolve) => setImmediate(resolve));

    const minutesOf = (eventTypeId: number): number => {
      const service = Object.entries(account.eventTypes).find(([, id]) => id === eventTypeId)?.[0] ?? "";
      return account.rules.services[service] ?? 0;
    };
    const free = (eventTypeId: number, from: Date, to: Date, moving?: string): string[] => {
      const busy = [...blocked, ...bookings.filter((one) => one.status === "accepted" && one.uid !== moving).map((one) => ({ from: Date.parse(one.start), to: Date.parse(one.end) }))];
      return freeSlots({ rules: account.rules, minutes: minutesOf(eventTypeId), from, to, now: clock.now(), busy }).map(({ startsAt }) => startsAt);
    };
    const make = (start: string, eventTypeId: number, attendees: FakeCalBooking["attendees"], metadata: Record<string, string>): FakeCalBooking => {
      const booking: FakeCalBooking = {
        uid: `cal-${++next}`,
        eventTypeId,
        status: "accepted",
        start: new Date(start).toISOString(),
        end: new Date(Date.parse(start) + minutesOf(eventTypeId) * 60_000).toISOString(),
        attendees,
        metadata,
      };
      bookings.push(booking);
      return booking;
    };
    const isFree = (eventTypeId: number, start: string, moving?: string): boolean => free(eventTypeId, new Date(start), new Date(Date.parse(start) + 1), moving).length > 0;

    if (method === "GET" && url.pathname === "/v2/slots") {
      const found = free(Number(url.searchParams.get("eventTypeId")), new Date(url.searchParams.get("start") ?? ""), new Date(url.searchParams.get("end") ?? ""), url.searchParams.get("bookingUidToReschedule") ?? undefined);
      const data: Record<string, { start: string }[]> = {};
      for (const start of found) (data[start.slice(0, 10)] ??= []).push({ start });
      return { body: { status: "success", data } };
    }
    if (method === "GET" && url.pathname === "/v2/bookings") {
      const types = new Set((url.searchParams.get("eventTypeIds") ?? "").split(",").map(Number));
      const skip = Number(url.searchParams.get("skip") ?? 0);
      const take = Number(url.searchParams.get("take") ?? 100);
      return { body: { status: "success", data: bookings.filter(({ eventTypeId }) => types.has(eventTypeId)).slice(skip, skip + take) } };
    }
    if (method === "POST" && url.pathname === "/v2/bookings") {
      if (!isFree(sent.eventTypeId, sent.start)) return refused(400, "User either already has booking at this time or is not available");
      return { status: 201, body: { status: "success", data: make(sent.start, sent.eventTypeId, [sent.attendee], sent.metadata) } };
    }
    const match = /^\/v2\/bookings\/([^/]+)\/(reschedule|cancel)$/.exec(url.pathname);
    const booking = bookings.find(({ uid }) => uid === match?.[1]);
    if (method !== "POST" || match === null || booking === undefined) return refused(404, "Not found");
    if (match[2] === "cancel") {
      booking.status = "cancelled";
      return { body: { status: "success", data: booking } };
    }
    if (!isFree(booking.eventTypeId, sent.start, booking.uid)) return refused(400, "User either already has booking at this time or is not available");
    booking.status = "cancelled";
    return { body: { status: "success", data: make(sent.start, booking.eventTypeId, booking.attendees, booking.metadata) } };
  });

  return {
    ...server,
    keys,
    bookings: (apiKey) => state.get(apiKey)?.bookings ?? [],
    block: (apiKey, from, to) => void state.get(apiKey)?.blocked.push({ from: Date.parse(from), to: Date.parse(to) }),
  };
}
