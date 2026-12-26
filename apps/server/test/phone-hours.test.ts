import { describe, expect, it } from "vitest";
import { isOpen, readClosedDay, readHours, writtenHours, type WeekHours } from "../src/phone/hours.ts";

const hoursOf = (written: Record<string, string>): WeekHours => {
  const read = readHours(written);
  if ("problem" in read) throw new Error(read.problem);
  return read.hours;
};

describe("the hours of a business", () => {
  it("are read as its owner writes them, in English or in Spanish", () => {
    const office = { 1: [{ from: "08:00", to: "18:00" }], 2: [{ from: "08:00", to: "18:00" }], 6: [{ from: "09:00", to: "12:00" }, { from: "13:00", to: "14:00" }] };
    expect(hoursOf({ "mon-tue": "8:00-18:00", sat: "13:00-14:00, 9:00-12:00" })).toEqual(office);
    expect(hoursOf({ "Lun-Mar": "8:00 - 18:00", sábado: "9:00-12:00,13:00-14:00" })).toEqual(office);
    expect(Object.keys(hoursOf({ "sat-mon": "0:00-24:00" })).sort()).toEqual(["0", "1", "6"]);
    expect(hoursOf({})).toEqual({});
  });

  it.each([
    [{ weekdays: "8:00-18:00" }, '"weekdays" is not a day'],
    [{ "mon-tue-wed": "8:00-18:00" }, "is not a day"],
    [{ mon: "8-18" }, '"8-18" is not a time'],
    [{ mon: "18:00-8:00" }, "is not a time"],
    [{ mon: "8:00-25:00" }, "is not a time"],
    [{ mon: "8:00-24:30" }, "is not a time"],
    [{ mon: "8:00-12:00, 11:00-14:00" }, "is not a time"],
    [{ mon: "" }, "is not a time"],
    [{ "mon-fri": "8:00-18:00", wed: "9:00-10:00" }, "repeats a day"],
  ])("%o: says what is wrong", (written, problem) => {
    expect(readHours(written as Record<string, string>)).toMatchObject({ problem: expect.stringContaining(problem) as string });
  });

  it.each([
    ["2026-12-28T15:59:00Z", false],
    ["2026-12-28T16:00:00Z", true],
    ["2026-12-29T01:59:00Z", true],
    ["2026-12-29T02:00:00Z", false],
    // Friday, December 25, and Monday, January 4, which only that year is closed.
    ["2026-12-25T18:00:00Z", false],
    ["2027-01-04T18:00:00Z", false],
    ["2027-01-11T18:00:00Z", true],
    ["2026-12-27T18:00:00Z", false],
  ])("at %s, is open: %s", (now, open) => {
    // Winter in Los Angeles is eight hours behind.
    const opening = { timeZone: "America/Los_Angeles", hours: hoursOf({ "mon-fri": "8:00-18:00" }), closedDays: ["*-12-25", "2027-01-04"] };
    expect(isOpen(opening, new Date(now))).toBe(open);
  });

  it("are told as a person says them", () => {
    const hours = hoursOf({ "mon-fri": "8:00-12:00, 13:00-18:00", sat: "9:00-14:00" });
    expect(writtenHours(hours, "en")).toBe("Monday to Friday, 8:00 AM to 12:00 PM and 1:00 PM to 6:00 PM; Saturday, 9:00 AM to 2:00 PM");
    expect(writtenHours(hours, "es")).toBe("lunes a viernes, 8:00 a. m. a 12:00 p. m. y 1:00 p. m. a 6:00 p. m.; sábado, 9:00 a. m. a 2:00 p. m.");
    expect(writtenHours({}, "es")).toBe("no abre");
  });

  it.each([
    ["12-25", "*-12-25"],
    ["02-29", "*-02-29"],
    ["2026-11-26", "2026-11-26"],
    ["2026-02-29", undefined],
    ["25-12", undefined],
    ["Christmas", undefined],
  ])("the closed day %o", (text, read) => {
    expect(readClosedDay(text)).toBe(read);
  });
});
