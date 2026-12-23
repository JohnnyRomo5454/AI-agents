import type { TenantId } from "@ai-agents/contracts";
import { ManualClock, seededRandom, toLocal } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { MemoryCalendar, type CalendarRules } from "../src/index.ts";
import { calendarContract, CONTRACT_NOW, contractRules } from "../src/testing/index.ts";

const [mine, theirs] = ["one", "two"] as [TenantId, TenantId];
const create = (rules: CalendarRules = contractRules, now = CONTRACT_NOW) => ({
  calendar: new MemoryCalendar({ rules: { [mine]: rules, [theirs]: rules }, clock: new ManualClock(now), random: seededRandom(1) }),
  mine,
  theirs,
});

describe("the calendar in memory", () => {
  it.each(calendarContract)("$name", ({ check }) => check(() => create()));

  const allNight: CalendarRules = { ...contractRules, hours: { 0: [{ from: "00:00", to: "24:00" }] }, noticeMinutes: 0, horizonDays: 400 };
  const startsOn = async (now: string, from: string, to: string) => (await create(allNight, now).calendar.findSlots(mine, { service: "Inspection", from, to })).map(({ startsAt }) => toLocal(startsAt, "America/Chicago").time);

  it("does not offer the hour that does not exist in spring", async () => {
    expect(await startsOn("2026-03-08T00:00:00Z", "2026-03-08T07:00:00Z", "2026-03-08T09:30:00Z")).toEqual(["01:00", "01:30", "03:00", "03:30", "04:00"]);
  });

  it("offers once each time of the hour that is repeated in autumn", async () => {
    expect(await startsOn("2026-11-01T00:00:00Z", "2026-11-01T05:30:00Z", "2026-11-01T08:30:00Z")).toEqual(["00:30", "01:00", "01:30", "02:00"]);
  });

  it("closes every year on the same day, and starts no visit after the last hour", async () => {
    const rules: CalendarRules = { ...contractRules, specialDays: { "*-12-25": [] }, lastStart: "13:30", horizonDays: 900 };
    const { calendar } = create(rules, "2026-12-01T00:00:00Z");
    expect(await calendar.findSlots(mine, { service: "Cleaning", from: "2028-12-25T06:00:00Z", to: "2028-12-26T06:00:00Z" })).toEqual([]);
    const slots = await calendar.findSlots(mine, { service: "Cleaning", from: "2026-12-02T06:00:00Z", to: "2026-12-03T06:00:00Z" });
    expect(toLocal(slots.at(-1)?.startsAt ?? "", "America/Chicago").time).toBe("13:30");
  });
});
