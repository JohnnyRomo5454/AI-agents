import assert from "node:assert/strict";
import { AppError, type Booking, type CalendarPort, type ErrorCode, type Slot, type TenantId, type Timestamp } from "@ai-agents/contracts";
import { fromLocal, toLocal } from "@ai-agents/core";
import type { CalendarRules } from "../memory-calendar.ts";

/** The business of the tests. Whoever adapts a real calendar gives it these hours. */
export const contractRules: CalendarRules = {
  timeZone: "America/Chicago",
  services: { Cleaning: 120, Inspection: 60 },
  hours: Object.fromEntries([0, 1, 2, 3, 4, 5].map((day) => [day, [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }]])),
  specialDays: { "2026-03-12": [], "2026-03-13": [{ from: "08:00", to: "10:00" }] },
  marginMinutes: 30,
  stepMinutes: 30,
  noticeMinutes: 120,
  horizonDays: 60,
};
/** Friday, 7:00 in the morning of Chicago. The clock changes on Sunday the 8th. */
export const CONTRACT_NOW = "2026-03-06T13:00:00.000Z";

export interface CalendarSetup {
  calendar: CalendarPort;
  /** Two businesses with the same hours. */
  mine: TenantId;
  theirs: TenantId;
}
export interface CalendarCase {
  name: string;
  check: (create: () => CalendarSetup | Promise<CalendarSetup>) => Promise<void>;
}

const ZONE = contractRules.timeZone;
const at = (date: string, time: string): Timestamp => {
  const instant = fromLocal({ date, time }, ZONE);
  assert.ok(instant, `${date} ${time} must exist`);
  return instant.toISOString();
};
const day = (date: string, service = "Cleaning") => ({ service, from: at(date, "00:00"), to: at(date, "23:59") });
const starts = (slots: readonly Slot[]): string[] => slots.map(({ startsAt }) => toLocal(startsAt, ZONE).time);
const visit = (date: string, time: string, service = "Cleaning"): Omit<Booking, "id" | "status"> => ({
  service,
  customerName: "Laura Gómez",
  customerPhone: "+1 (512) 555-0142",
  customerEmail: "laura@example.test",
  notes: "12 Elm Street, the door on the left",
  startsAt: at(date, time),
  endsAt: new Date(Date.parse(at(date, time)) + (contractRules.services[service] ?? 0) * 60_000).toISOString(),
});
const slotAt = (date: string, time: string): Slot => {
  const { startsAt, endsAt } = visit(date, time);
  return { startsAt, endsAt };
};
const fails = (work: Promise<unknown>, code: ErrorCode): Promise<void> => assert.rejects(work, (error) => error instanceof AppError && error.code === code);
const confirmed = async ({ calendar, mine }: CalendarSetup): Promise<Booking[]> => (await calendar.findBookings(mine, { phone: "512-555-0142" })).filter(({ status }) => status === "confirmed");

const MONDAY = "2026-03-09";
const TUESDAY = "2026-03-10";

export const calendarContract: readonly CalendarCase[] = [
  {
    name: "offers the times in which the whole visit fits, around the break",
    check: async (create) => {
      const { calendar, mine } = await create();
      assert.deepEqual(starts(await calendar.findSlots(mine, day(MONDAY))), ["08:00", "08:30", "09:00", "09:30", "10:00", "13:00", "13:30", "14:00", "14:30", "15:00"]);
      const [first] = await calendar.findSlots(mine, day(MONDAY, "Inspection"));
      assert.deepEqual(first, { startsAt: at(MONDAY, "08:00"), endsAt: at(MONDAY, "09:00") });
      assert.equal(starts(await calendar.findSlots(mine, day(MONDAY, "Inspection"))).at(-1), "16:00");
    },
  },
  {
    name: "respects closed days, holidays and short days",
    check: async (create) => {
      const { calendar, mine } = await create();
      const of = async (date: string) => starts(await calendar.findSlots(mine, day(date)));
      assert.deepEqual(await of("2026-03-07"), []);
      assert.deepEqual(await of("2026-03-12"), []);
      assert.deepEqual(await of("2026-03-13"), ["08:00"]);
    },
  },
  {
    name: "offers nothing in the past, too soon or too far, and only inside the range that was asked",
    check: async (create) => {
      const { calendar, mine } = await create();
      assert.deepEqual(await calendar.findSlots(mine, day("2026-03-05")), []);
      assert.equal(starts(await calendar.findSlots(mine, day("2026-03-06")))[0], "09:00");
      assert.deepEqual(await calendar.findSlots(mine, day("2026-06-01")), []);
      assert.deepEqual(starts(await calendar.findSlots(mine, { service: "Cleaning", from: at(MONDAY, "09:00"), to: at(MONDAY, "10:00") })), ["09:00", "09:30"]);
      assert.deepEqual(await calendar.findSlots(mine, { service: "Cleaning", from: at(MONDAY, "10:00"), to: at(MONDAY, "09:00") }), []);
    },
  },
  {
    name: "keeps the hour of the wall when the clock changes",
    check: async (create) => {
      const { calendar, mine } = await create();
      const first = async (date: string) => (await calendar.findSlots(mine, day(date)))[0]?.startsAt;
      assert.equal(await first("2026-03-06"), "2026-03-06T15:00:00.000Z");
      // The same day of the change, and from then on: 8:00 is one hour earlier in UTC.
      assert.equal(await first("2026-03-08"), "2026-03-08T13:00:00.000Z");
      assert.equal(await first(MONDAY), "2026-03-09T13:00:00.000Z");
    },
  },
  {
    name: "says that nobody gives a service, instead of that there is no time",
    check: async (create) => {
      const { calendar, mine } = await create();
      await fails(calendar.findSlots(mine, day(MONDAY, "Haircut")), "not_found");
      await fails(calendar.book(mine, { ...visit(MONDAY, "09:00"), service: "Haircut" }, "k"), "not_found");
    },
  },
  {
    name: "books, gives back what was asked, and leaves the margin before the next one",
    check: async (create) => {
      const { calendar, mine } = await create();
      const booking = await calendar.book(mine, visit(MONDAY, "13:00"), "k");
      const { id, ...rest } = booking;
      assert.ok(id.length > 0);
      assert.deepEqual(rest, { ...visit(MONDAY, "13:00"), status: "confirmed" });
      assert.deepEqual(starts(await calendar.findSlots(mine, day(MONDAY))), ["08:00", "08:30", "09:00", "09:30", "10:00"]);
      assert.deepEqual(starts(await calendar.findSlots(mine, day(MONDAY, "Inspection"))).slice(-3), ["11:00", "15:30", "16:00"]);
    },
  },
  {
    name: "gives the same booking for the same key, also when both arrive together",
    check: async (create) => {
      const setup = await create();
      const { calendar, mine } = setup;
      const [first, second] = await Promise.all([calendar.book(mine, visit(MONDAY, "09:00"), "k"), calendar.book(mine, visit(MONDAY, "09:00"), "k")]);
      assert.equal(first.id, second.id);
      assert.equal((await calendar.book(mine, visit(MONDAY, "09:00"), "k")).id, first.id);
      assert.equal((await confirmed(setup)).length, 1);
    },
  },
  {
    name: "gives a time to only one of the ones who want it",
    check: async (create) => {
      const setup = await create();
      const { calendar, mine } = setup;
      const results = await Promise.allSettled([1, 2, 3, 4].map((n) => calendar.book(mine, visit(MONDAY, "09:00"), `k${n}`)));
      assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
      await fails(calendar.book(mine, visit(MONDAY, "10:00"), "overlaps"), "conflict");
      await fails(calendar.book(mine, visit(MONDAY, "09:00", "Inspection"), "inside"), "conflict");
      assert.equal((await confirmed(setup)).length, 1);
    },
  },
  {
    name: "does not book what it would not offer",
    check: async (create) => {
      const setup = await create();
      const { calendar, mine } = setup;
      for (const [date, time] of [["2026-03-07", "09:00"], ["2026-03-12", "09:00"], [MONDAY, "11:00"], [MONDAY, "20:00"], ["2026-03-05", "09:00"], ["2026-03-06", "08:00"], ["2026-06-01", "09:00"]] as const) {
        await fails(calendar.book(mine, visit(date, time), `${date} ${time}`), "conflict");
      }
      assert.equal((await confirmed(setup)).length, 0);
    },
  },
  {
    name: "moves a booking in one step, once, and frees the old time",
    check: async (create) => {
      const setup = await create();
      const { calendar, mine } = setup;
      const { id } = await calendar.book(mine, visit(MONDAY, "09:00"), "k");
      const moved = await calendar.reschedule(mine, id, slotAt(TUESDAY, "10:00"), "m");
      assert.equal(moved.id, id);
      assert.equal(moved.startsAt, at(TUESDAY, "10:00"));
      assert.deepEqual(await calendar.reschedule(mine, id, slotAt(TUESDAY, "10:00"), "m"), moved);
      assert.equal((await confirmed(setup)).length, 1);
      assert.ok(starts(await calendar.findSlots(mine, day(MONDAY))).includes("09:00"));
      // Its own time does not stop it from moving half an hour.
      assert.equal((await calendar.reschedule(mine, id, slotAt(TUESDAY, "09:30"), "m2")).startsAt, at(TUESDAY, "09:30"));
    },
  },
  {
    name: "leaves a booking where it was when the new time is taken",
    check: async (create) => {
      const { calendar, mine } = await create();
      const { id } = await calendar.book(mine, visit(MONDAY, "08:00"), "k1");
      await calendar.book(mine, { ...visit(MONDAY, "13:00"), customerPhone: "512-555-0177", customerEmail: "ramona@example.test" }, "k2");
      await fails(calendar.reschedule(mine, id, slotAt(MONDAY, "14:00"), "m"), "conflict");
      const [booking] = await calendar.findBookings(mine, { phone: "5125550142" });
      assert.equal(booking?.startsAt, at(MONDAY, "08:00"));
    },
  },
  {
    name: "cancels, also twice, and the time is free again",
    check: async (create) => {
      const { calendar, mine } = await create();
      const { id } = await calendar.book(mine, visit(MONDAY, "09:00"), "k");
      assert.equal((await calendar.cancel(mine, id, "c")).status, "cancelled");
      assert.equal((await calendar.cancel(mine, id, "c2")).status, "cancelled");
      assert.ok(starts(await calendar.findSlots(mine, day(MONDAY))).includes("09:00"));
      await fails(calendar.reschedule(mine, id, slotAt(TUESDAY, "09:00"), "m"), "conflict");
      await fails(calendar.cancel(mine, "none", "c3"), "not_found");
    },
  },
  {
    name: "finds the bookings of a person whatever the form of the phone or the email, and never all of them",
    check: async (create) => {
      const { calendar, mine } = await create();
      const { id } = await calendar.book(mine, visit(MONDAY, "09:00"), "k");
      const ids = async (input: { phone?: string; email?: string }) => (await calendar.findBookings(mine, input)).map((one) => one.id);
      assert.deepEqual(await ids({ phone: "512.555.0142" }), [id]);
      assert.deepEqual(await ids({ email: " LAURA@example.test" }), [id]);
      assert.deepEqual(await ids({ phone: "512-555-0142", email: "other@example.test" }), []);
      assert.deepEqual(await ids({ phone: "512-555-0199" }), []);
      assert.deepEqual(await ids({ phone: "0142" }), []);
      assert.deepEqual(await ids({}), []);
      assert.deepEqual(await ids({ phone: "", email: "" }), []);
    },
  },
  {
    name: "keeps each business apart",
    check: async (create) => {
      const { calendar, mine, theirs } = await create();
      const { id } = await calendar.book(mine, visit(MONDAY, "09:00"), "k");
      assert.deepEqual(await calendar.findBookings(theirs, { phone: "512-555-0142" }), []);
      await fails(calendar.cancel(theirs, id, "c"), "not_found");
      await fails(calendar.reschedule(theirs, id, slotAt(TUESDAY, "09:00"), "m"), "not_found");
      // The same time and the same key, in the other one.
      assert.equal((await calendar.book(theirs, visit(MONDAY, "09:00"), "k")).status, "confirmed");
    },
  },
];
