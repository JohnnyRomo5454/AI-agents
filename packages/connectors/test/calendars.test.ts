import type { Booking, TenantId } from "@ai-agents/contracts";
import { ManualClock, seededRandom } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { CalCalendar } from "../src/calendar/cal.ts";
import { GoogleCalendar } from "../src/calendar/google.ts";
import { MemoryCoordinator } from "../src/coordinator.ts";
import type { Fetch } from "../src/http/request.ts";
import type { AccessSession } from "../src/oauth/session.ts";
import { calendarContract, CONTRACT_NOW, contractRules } from "../src/testing/calendar-contract.ts";
import { fakeCal } from "../src/testing/fake-cal.ts";
import { fakeGoogleCalendar } from "../src/testing/fake-google-calendar.ts";
import { answeringLate } from "../src/testing/fake-http.ts";

const [mine, theirs] = ["one", "two"] as [TenantId, TenantId];
const rules = { [mine]: contractRules, [theirs]: contractRules };
const keys: Record<string, string> = { [mine]: "token-one", [theirs]: "token-two" };
const access: AccessSession = { use: (tenantId, work) => work(keys[tenantId] ?? "") };

const MONDAY_9 = "2026-03-09T14:00:00.000Z";
const MONDAY_10 = "2026-03-09T15:00:00.000Z";
const MONDAY_13 = "2026-03-09T18:00:00.000Z";
const MONDAY_15 = "2026-03-09T20:00:00.000Z";
const visit = (startsAt = MONDAY_9): Omit<Booking, "id" | "status"> => ({ service: "Cleaning", customerName: "Laura Gómez", customerPhone: "512-555-0142", startsAt, endsAt: new Date(Date.parse(startsAt) + 7_200_000).toISOString() });
const monday = { service: "Cleaning", from: "2026-03-09T00:00:00.000Z", to: "2026-03-10T00:00:00.000Z" };

function google({ send, pageSize }: { send?: (fetch: Fetch) => Fetch; pageSize?: number } = {}) {
  const server = fakeGoogleCalendar({ "one@example.test": "token-one", "two@example.test": "token-two" }, pageSize);
  const make = (): GoogleCalendar =>
    new GoogleCalendar({
      rules,
      calendarId: (tenantId) => `${tenantId}@example.test`,
      access,
      clock: new ManualClock(CONTRACT_NOW),
      random: seededRandom(1),
      fetch: send?.(server.fetch) ?? server.fetch,
      timeoutMs: 50,
    });
  return { server, calendar: make(), another: make };
}

function cal({ send }: { send?: (fetch: Fetch) => Fetch } = {}) {
  const clock = new ManualClock(CONTRACT_NOW);
  const eventTypes = { Cleaning: 11, Inspection: 12 };
  const server = fakeCal(
    [
      { apiKey: "token-one", rules: contractRules, eventTypes },
      { apiKey: "token-two", rules: contractRules, eventTypes },
    ],
    clock,
  );
  const coordinator = new MemoryCoordinator(clock);
  const make = (): CalCalendar => new CalCalendar({ rules, eventTypes: () => eventTypes, access, coordinator, clock, random: seededRandom(1), fetch: send?.(server.fetch) ?? server.fetch, timeoutMs: 50 });
  return { server, calendar: make(), another: make };
}

describe("Google Calendar", () => {
  it.each(calendarContract)("$name", ({ check }) => check(() => ({ calendar: google().calendar, mine, theirs })));

  it("does not offer what somebody put on the calendar by hand, a whole day included", async () => {
    const { server, calendar } = google();
    server.add("one@example.test", { start: { dateTime: MONDAY_13 }, end: { dateTime: MONDAY_15 } });
    const starts = (await calendar.findSlots(mine, monday)).map(({ startsAt }) => startsAt);
    expect(starts).toContain(MONDAY_9);
    expect(starts).not.toContain(MONDAY_13);
    server.add("one@example.test", { start: { date: "2026-03-09" }, end: { date: "2026-03-10" } });
    expect(await calendar.findSlots(mine, monday)).toEqual([]);
  });

  it("offers what an event marked as free leaves", async () => {
    const { server, calendar } = google();
    server.add("one@example.test", { transparency: "transparent", start: { date: "2026-03-09" }, end: { date: "2026-03-10" } });
    expect(await calendar.findSlots(mine, monday)).not.toEqual([]);
  });

  it("reads every page of the calendar", async () => {
    const { server, calendar } = google({ pageSize: 1 });
    for (const hour of ["14", "18"]) server.add("one@example.test", { start: { dateTime: `2026-03-09T${hour}:00:00Z` }, end: { dateTime: `2026-03-09T${hour}:30:00Z` } });
    const starts = (await calendar.findSlots(mine, monday)).map(({ startsAt }) => startsAt);
    expect(starts).not.toContain(MONDAY_9);
    expect(starts).not.toContain(MONDAY_13);
  });

  it("gives one time to one of two processes that want it at the same moment", async () => {
    const { calendar, another, server } = google();
    const results = await Promise.allSettled([calendar.book(mine, visit(), "a"), another().book(mine, visit(), "b")]);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(server.events("one@example.test").filter(({ status }) => status === "confirmed")).toHaveLength(1);
  });

  it("finds what it booked when the answer of Google arrives after the deadline", async () => {
    let late = true;
    const { calendar, server } = google({ send: (fetch) => answeringLate(fetch, (method) => method === "POST" && late) });
    await expect(calendar.book(mine, visit(), "k")).rejects.toMatchObject({ code: "timeout", retryable: true });
    late = false;
    expect(await calendar.book(mine, visit(), "k")).toMatchObject({ status: "confirmed", startsAt: MONDAY_9 });
    expect(server.events("one@example.test")).toHaveLength(1);
  });

  it("reads the time that a person moved a visit to", async () => {
    const { calendar, server } = google();
    await calendar.book(mine, visit(), "k");
    const [event] = server.events("one@example.test");
    Object.assign(event ?? {}, { start: { dateTime: MONDAY_13 }, end: { dateTime: MONDAY_15 } });
    expect(await calendar.findBookings(mine, { phone: "5125550142" })).toMatchObject([{ startsAt: MONDAY_13 }]);
  });

  it("says that the calendar cannot be reached with a token that is no good, without naming the customer", async () => {
    const { calendar, server } = google();
    server.tokens.get("one@example.test")?.clear();
    await expect(calendar.book(mine, visit(), "k")).rejects.toMatchObject({ code: "unauthorized", message: "The other system answered 401" });
  });
});

describe("Cal.com", () => {
  it.each(calendarContract)("$name", ({ check }) => check(() => ({ calendar: cal().calendar, mine, theirs })));

  it("does not offer what another calendar of the account has taken", async () => {
    const { server, calendar } = cal();
    server.block("token-one", MONDAY_13, MONDAY_15);
    const starts = (await calendar.findSlots(mine, monday)).map(({ startsAt }) => startsAt);
    expect(starts).toContain(MONDAY_9);
    expect(starts).not.toContain(MONDAY_13);
  });

  it("finds what it booked when the answer of Cal.com arrives after the deadline", async () => {
    let late = true;
    const { calendar, server } = cal({ send: (fetch) => answeringLate(fetch, (method) => method === "POST" && late) });
    await expect(calendar.book(mine, visit(), "k")).rejects.toMatchObject({ code: "timeout" });
    late = false;
    expect(await calendar.book(mine, visit(), "k")).toMatchObject({ status: "confirmed" });
    expect(server.bookings("token-one")).toHaveLength(1);
  });

  it("ignores a move that arrives again after the visit has moved somewhere else", async () => {
    const { calendar, another } = cal();
    const { id } = await calendar.book(mine, visit(), "k");
    const to = (startsAt: string) => ({ startsAt, endsAt: new Date(Date.parse(startsAt) + 7_200_000).toISOString() });
    await calendar.reschedule(mine, id, to(MONDAY_13), "first");
    await calendar.reschedule(mine, id, to(MONDAY_10), "second");
    expect(await another().reschedule(mine, id, to(MONDAY_13), "first")).toMatchObject({ startsAt: MONDAY_10 });
    expect(await calendar.findBookings(mine, { phone: "5125550142" })).toMatchObject([{ id, startsAt: MONDAY_10, status: "confirmed" }]);
  });

  it("sends the key in the metadata and the version of each endpoint", async () => {
    const { calendar, server } = cal();
    await calendar.book(mine, visit(), "k");
    const post = server.requests.find(({ method }) => method === "POST");
    expect(post?.headers["cal-api-version"]).toBe("2024-08-13");
    expect(JSON.parse(post?.body ?? "{}")).toMatchObject({ eventTypeId: 11, attendee: { phoneNumber: "+5125550142" }, metadata: { aiPhone: "512-555-0142" } });
    expect(server.requests.find(({ url }) => url.pathname === "/v2/slots")?.headers["cal-api-version"]).toBe("2024-09-04");
  });
});
