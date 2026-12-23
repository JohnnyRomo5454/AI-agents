import { describe, expect, it } from "vitest";
import { addDays, fromLocal, isRealDate, readFigures, toLocal, weekdayOf } from "../src/index.ts";

const CHICAGO = "America/Chicago";
const instant = (date: string, time: string, zone = CHICAGO): string | undefined => fromLocal({ date, time }, zone)?.toISOString();

describe("the time of a place", () => {
  it.each([
    ["2026-07-21", "15:00", CHICAGO, "2026-07-21T20:00:00.000Z"],
    ["2026-12-21", "15:00", CHICAGO, "2026-12-21T21:00:00.000Z"],
    ["2026-07-21", "00:00", CHICAGO, "2026-07-21T05:00:00.000Z"],
    ["2026-07-21", "09:15", "Asia/Kathmandu", "2026-07-21T03:30:00.000Z"],
    ["2026-07-21", "09:00", "Pacific/Auckland", "2026-07-20T21:00:00.000Z"],
  ])("%s %s in %s", (date, time, zone, expected) => {
    expect(instant(date, time, zone)).toBe(expected);
    expect(toLocal(expected, zone)).toEqual({ date, time });
  });

  it("does not exist in the hour that spring skips", () => {
    expect(instant("2026-03-08", "02:30")).toBeUndefined();
    expect(instant("2026-03-08", "01:59")).toBe("2026-03-08T07:59:00.000Z");
    expect(instant("2026-03-08", "03:00")).toBe("2026-03-08T08:00:00.000Z");
  });

  it("is the first of the two in the hour that autumn repeats", () => {
    expect(instant("2026-11-01", "01:30")).toBe("2026-11-01T06:30:00.000Z");
    expect(instant("2026-11-01", "02:00")).toBe("2026-11-01T08:00:00.000Z");
  });

  it("is nothing when it is not a time", () => expect(instant("2026-13-40", "09:00")).toBeUndefined());
});

it("counts days without caring about the clock", () => {
  expect(addDays("2026-03-07", 2)).toBe("2026-03-09");
  expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
  expect(weekdayOf("2026-07-21")).toBe(2);
  expect([isRealDate("2026-02-28"), isRealDate("2026-02-30"), isRealDate("tomorrow")]).toEqual([true, false, false]);
});

describe("figures as they are said", () => {
  const read = (text: string) => readFigures(text).figures.map(({ kind, values }) => `${kind} ${values.join("|")}`);
  it.each([
    ["on Tuesday, July twenty-first at three in the afternoon", ["date *-07-21", "time 15:00"]],
    ["on the third of May at nine thirty in the morning", ["date *-05-03", "time 09:30"]],
    ["July first", ["date *-07-01"]],
    ["at half past three in the afternoon", ["time 15:30"]],
    ["at a quarter to four in the afternoon", ["time 15:45"]],
    ["at quarter to one", ["time 00:45|12:45"]],
    ["at ten o'clock in the morning", ["time 10:00"]],
    ["el martes veintiuno de julio a las tres y media de la tarde", ["date *-07-21", "time 15:30"]],
    ["el primero de mayo a las nueve menos cuarto de la mañana", ["date *-05-01", "time 08:45"]],
    ["a la una de la tarde", ["time 13:00"]],
    ["a la una y cuarto de la tarde", ["time 13:15"]],
    ["five one two, five five five, oh one four two", ["phone 5125550142"]],
    ["cinco cinco cinco, cero uno cuatro dos", ["phone 5550142"]],
    ["five one two double five five oh one double four", ["phone 5125550144"]],
    ["two hundred and sixty-five dollars", ["money 265"]],
    ["one, two or three rooms", ["number 1", "number 2", "number 3"]],
    ["I waited two hours and a half", ["duration 150"]],
  ])("%s", (text, expected) => expect(read(text)).toEqual(expected));
});
