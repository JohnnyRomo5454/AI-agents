import { describe, expect, it } from "vitest";
import { writtenDate, writtenMoment, writtenPhone, writtenTime } from "../src/index.ts";

describe("what is written for a person", () => {
  it.each([
    ["2026-07-21", "15:00", "Tuesday, July 21 at 3:00 PM", "martes 21 de julio a las 3:00 p. m."],
    ["2026-12-29", "13:30", "Tuesday, December 29 at 1:30 PM", "martes 29 de diciembre a la 1:30 p. m."],
    ["2026-08-01", "00:05", "Saturday, August 1 at 12:05 AM", "sábado 1 de agosto a las 12:05 a. m."],
    ["2026-08-01", "12:00", "Saturday, August 1 at 12:00 PM", "sábado 1 de agosto a las 12:00 p. m."],
    ["2026-08-01", "01:00", "Saturday, August 1 at 1:00 AM", "sábado 1 de agosto a la 1:00 a. m."],
  ])("%s at %s", (date, time, en, es) => {
    expect([writtenMoment({ date, time }, "en"), writtenMoment({ date, time }, "es")]).toEqual([en, es]);
    expect(en).toBe(`${writtenDate(date, "en")} at ${writtenTime(time, "en")}`);
  });

  it("does not take midnight at the end of a day for the afternoon", () => {
    expect(writtenTime("24:00", "en")).toBe("12:00 AM");
  });

  it.each([
    ["6045550142", "(604) 555-0142"],
    ["+16045550142", "(604) 555-0142"],
    ["1 (604) 555 0142", "(604) 555-0142"],
    ["+593 98 555 0142", "+593 98 555 0142"],
    ["555-0142", "555-0142"],
    ["", ""],
  ])("the phone %o", (phone, written) => {
    expect(writtenPhone(phone)).toBe(written);
  });
});
