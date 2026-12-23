import { describe, expect, it } from "vitest";
import { readWhen } from "../src/when.ts";

/** A Monday. */
const TODAY = "2026-07-20";
const daysOf = (text: string, today = TODAY): string => {
  const { days, problem } = readWhen(text, today);
  return problem ?? (days === undefined ? "none" : days.from === days.to ? days.from : `${days.from}..${days.to}`);
};
const timesOf = (text: string): string => {
  const { times, between } = readWhen(text, TODAY);
  return between === undefined ? times.join("|") : `${between.from}..${between.to}`;
};

describe("the day", () => {
  it.each([
    ["today", "2026-07-20"],
    ["tomorrow", "2026-07-21"],
    ["the day after tomorrow", "2026-07-22"],
    ["hoy por la tarde", "2026-07-20"],
    ["mañana", "2026-07-21"],
    ["mañana por la mañana", "2026-07-21"],
    ["pasado mañana en la mañana", "2026-07-22"],
    ["por la mañana", "none"],
    ["in the morning", "none"],
    ["on Tuesday", "2026-07-21"],
    ["el martes", "2026-07-21"],
    ["Monday", "2026-07-27"],
    ["this Friday", "2026-07-24"],
    ["next Tuesday", "2026-07-28"],
    ["el próximo martes", "2026-07-21"],
    ["el martes de la semana que viene", "2026-07-28"],
    ["Tuesday or Wednesday", "2026-07-21..2026-07-22"],
    ["el lunes o el viernes", "several"],
    ["this weekend", "2026-07-25..2026-07-26"],
    ["next weekend", "2026-08-01..2026-08-02"],
    ["el fin de semana", "2026-07-25..2026-07-26"],
    ["next week", "2026-07-27..2026-08-02"],
    ["la próxima semana", "2026-07-27..2026-08-02"],
    ["later this week", "2026-07-20..2026-07-26"],
    ["in two weeks", "2026-08-03"],
    ["dentro de tres días", "2026-07-23"],
    ["at the end of the month", "2026-07-25..2026-07-31"],
    ["a fin de mes", "2026-07-25..2026-07-31"],
    ["para fines de mes", "2026-07-25..2026-07-31"],
    ["a principios del mes", "2026-08-01..2026-08-07"],
    ["at the beginning of next month", "2026-08-01..2026-08-07"],
    ["a mediados de agosto", "2026-08-11..2026-08-20"],
    ["some day in August", "2026-08-01..2026-08-31"],
    ["el mes que viene", "2026-08-01..2026-08-31"],
    ["in January", "2027-01-01..2027-01-31"],
    ["July twenty-third", "2026-07-23"],
    ["the 23rd", "2026-07-23"],
    ["el veintitrés", "2026-07-23"],
    ["el 5", "2026-08-05"],
    ["on 2026-07-24", "2026-07-24"],
    ["el veintitrés de julio", "2026-07-23"],
    ["January fourth", "2027-01-04"],
    ["Thursday, July twenty-third", "2026-07-23"],
    ["Tuesday the twenty-third", "mismatch"],
    ["el viernes 23 de julio", "mismatch"],
    ["February thirtieth", "not_a_date"],
    // "July fifteen", heard wrong.
    ["July fifty", "not_a_date"],
    ["el cincuenta de julio", "not_a_date"],
    ["the third of July", "past"],
    ["yesterday", "past"],
    ["whenever you can", "none"],
    ["a deep cleaning that takes two hours", "none"],
  ])("%s", (text, expected) => expect(daysOf(text)).toBe(expected));

  it("at the end of a month, of a year and of a week", () => {
    expect(daysOf("a fin de mes", "2026-07-30")).toBe("2026-07-30..2026-07-31");
    expect(daysOf("next month", "2026-12-15")).toBe("2027-01-01..2027-01-31");
    expect(daysOf("the 31st", "2026-08-31")).toBe("2026-08-31");
    expect(daysOf("the 31st", "2026-06-10")).toBe("2026-07-31");
    expect(daysOf("tomorrow", "2026-12-31")).toBe("2027-01-01");
    expect(daysOf("this weekend", "2026-07-26")).toBe("2026-07-26");
    expect(daysOf("on Sunday", "2026-07-26")).toBe("2026-08-02");
    expect(daysOf("February twenty-ninth", "2027-12-01")).toBe("2028-02-29");
  });
});

describe("the hour", () => {
  it.each([
    ["at 3", "03:00|15:00"],
    ["a las 3", "03:00|15:00"],
    ["a las tres de la tarde", "15:00"],
    ["mañana a las 3 por la tarde", "15:00"],
    ["tomorrow afternoon at three", "15:00"],
    ["mañana a las nueve", "09:00|21:00"],
    ["tomorrow morning at 9", "09:00"],
    ["at half past two", "02:30|14:30"],
    ["at fifteen thirty", "15:30"],
    ["three", "03:00|15:00"],
    ["no, at ten instead", "10:00|22:00"],
    ["mejor a las diez", "10:00|22:00"],
    ["Thursday at two instead, please", "02:00|14:00"],
    ["today at four for a repair", "04:00|16:00"],
    ["el jueves a las tres para una limpieza", "03:00|15:00"],
    ["the house is at 12 Elm Street", ""],
    ["maybe three thirty", "03:30|15:30"],
    ["a las 15:00", "15:00"],
    ["a las 3 de la madrugada", "03:00"],
    ["at noon", "12:00"],
    ["in the morning", "00:00..12:00"],
    ["por la tarde", "12:00..20:00"],
    ["mañana en la mañana", "00:00..12:00"],
    ["mañana", ""],
    ["after two", "14:00..24:00"],
    ["después de las 2 de la tarde", "14:00..24:00"],
    ["before eleven", "00:00..11:00"],
    ["between two and four in the afternoon", "14:00..16:00"],
    ["at fifty", ""],
    ["on Tuesday", ""],
    ["the 23rd", ""],
  ])("%s", (text, expected) => expect(timesOf(text)).toBe(expected));
});

describe("said on a weekend", () => {
  it.each([
    ["next weekend", "2026-07-18", "2026-07-25..2026-07-26"],
    ["el próximo fin de semana", "2026-07-18", "2026-07-25..2026-07-26"],
    ["next weekend", "2026-07-19", "2026-07-25..2026-07-26"],
    ["this weekend", "2026-07-18", "2026-07-18..2026-07-19"],
  ])("%o on %s", (text, today, expected) => expect(daysOf(text, today)).toBe(expected));
});

describe("a day that is rejected", () => {
  it.each([
    ["not Tuesday, Wednesday", "2026-07-22"],
    ["el martes no, el miércoles", "2026-07-22"],
    ["no el martes, el jueves", "2026-07-23"],
    // Nothing else was said: it is what they are talking about.
    ["why not Tuesday?", "2026-07-21"],
    ["Tuesday or Wednesday", "2026-07-21..2026-07-22"],
  ])("%o", (text, expected) => expect(daysOf(text)).toBe(expected));
});
