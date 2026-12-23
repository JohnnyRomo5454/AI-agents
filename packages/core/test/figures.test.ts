import { describe, expect, it } from "vitest";
import { readFigures, sameFigure } from "../src/index.ts";

const values = (text: string): string[] => readFigures(text).figures.map(({ kind, values: all }) => `${kind} ${all.join("|")}`);

describe("the same figure, written in different ways", () => {
  it.each([
    ["$1,200", "1200 dólares"],
    ["$1,200.00", "US$1.200"],
    ["$1.2k", "one thousand two hundred dollars"],
    ["ciento veinte dólares", "$120"],
    ["twenty-five percent", "25 %"],
    ["por mil doscientos pesos", "MXN 1,200"],
    ["99 cents", "$0.99"],
    ["it is free of charge", "es gratis"],
    ["half price", "50%"],
    ["3 PM", "15:00"],
    ["a las 3 de la tarde", "3:00 p. m."],
    ["at 3", "15:00"],
    ["12 pm", "mediodía"],
    ["12 am", "a las 12 de la noche"],
    ["an hour and a half", "90 minutes"],
    ["una hora y media", "1.5 hours"],
    ["24 hours", "un día"],
    ["2 weeks", "14 días"],
    ["one year", "12 meses"],
    ["July 21", "21 de julio de 2026"],
    ["July 21st, 2026", "2026-07-21"],
    ["7/21/2026", "21 jul 2026"],
    ["the 21st", "2026-07-21"],
    ["(512) 555-0199", "+1 512 555 0199"],
    ["https://www.bright-home.test/book/", "bright-home.test/book"],
  ])("%s = %s", (one, other) => {
    const [[a], [b]] = [readFigures(one).figures, readFigures(other).figures];
    if (a === undefined || b === undefined) throw new Error(`Found nothing: ${JSON.stringify([values(one), values(other)])}`);
    expect(sameFigure(a, b), `${values(one).join()} / ${values(other).join()}`).toBe(true);
    expect(sameFigure(b, a)).toBe(true);
  });

  it.each([
    ["$38", "$83"],
    ["$38", "38%"],
    ["3 PM", "3 AM"],
    ["15:00", "3 AM"],
    ["50 dollars", "50 pesos"],
    ["$50", "50 euros"],
    ["2 days", "2 hours"],
    ["July 21, 2026", "July 21, 2027"],
    ["July 21", "June 21"],
    ["555-0199", "555-0198"],
    ["bright-home.test/book", "bright-h0me.test/book"],
    ["BH-102", "BH-103"],
  ])("%s is not %s", (one, other) => {
    const [[a], [b]] = [readFigures(one).figures, readFigures(other).figures];
    if (a === undefined || b === undefined) throw new Error("Found nothing");
    expect(sameFigure(a, b)).toBe(false);
  });
});

describe("what is a figure and what is not", () => {
  it.each<[string, string[]]>([
    ["The visit takes 2 to 4 hours.", ["duration 120", "duration 240"]],
    ["It takes between 2 and 3 days", ["duration 2880", "duration 4320"]],
    ["From $30 to $45, or 30-45 euros", ["money 30", "money 45", "money 30", "money 45"]],
    ["Costs $50 to 60", ["money 50", "money 60"]],
    ["10–15% off", ["percent 10", "percent 15"]],
    ["Open from 8 am to 6:30 pm", ["time 08:00", "time 18:30"]],
    ["We come from 2 to 4 pm", ["time 02:00|14:00", "time 16:00"]],
    ["Del 21 al 25 de julio", ["date *-07-21", "date *-07-25"]],
    ["July 21-25, 2026", ["date 2026-07-21", "date 2026-07-25"]],
    ["2026-07-21T15:00:00-05:00", ["date 2026-07-21", "time 15:00"]],
    ["On July 21 at 3 PM for $120", ["date *-07-21", "time 15:00", "money 120"]],
    ["El 5/7 a las 10", ["date *-05-07|*-07-05", "time 10:00|22:00"]],
    ["We are open 24/7", ["time 24/7"]],
    ["1. Kitchen\n2. Bathroom", []],
    ["Your code is BH-12", ["code bh-12"]],
    ["We may help you with that", []],
    ["We have 25 teams in Austin since 2012", ["number 25", "number 2012"]],
    ["Two, three and five", ["number 2", "number 3", "number 5"]],
    ["Una de nuestras personas te ayuda", []],
    ["Feel free to write to us", []],
    ["Write to hello@bright-home.test or see bright-home.test.", ["email hello@bright-home.test", "link bright-home.test"]],
    ["Call 512 555 0100 at 9 AM", ["phone 5125550100", "time 09:00"]],
    ["at 3 locations", ["number 3"]],
    ["A las 3 personas les gustó", ["time 03:00|15:00"]],
  ])("%s", (text, expected) => {
    expect(values(text)).toEqual(expected);
  });

  it("the rest is the text without them, except what identifies something", () => {
    expect(readFigures("The BH-102, with 3 bedrooms, costs $1,200 for 2 hours").rest).toBe("the bh-102, with 3 bedrooms, costs for");
  });

  it("a long text without spaces does not take forever", () => {
    const started = performance.now();
    for (const piece of ["1", "1,", "a.", "one ", "$", "12:", "1 a "]) readFigures(piece.repeat(8000));
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe('"once" is eleven only in Spanish', () => {
  it.each(["Once your booking is all set, you get a note.", "Once it is approved, we write to you.", "We come once or twice."])("%s", (text) =>
    expect(readFigures(text).figures).toEqual([]),
  );

  it.each([
    ["Son once dólares.", "money", "11"],
    ["Abrimos a las once.", "time", "11:00"],
    ["Cuesta once pesos.", "money", "11"],
    ["Dura once horas.", "duration", "660"],
    ["Tenemos once.", "number", "11"],
  ])("%s", (text, kind, value) => {
    const [figure, ...others] = readFigures(text).figures;
    expect(others).toEqual([]);
    expect(figure?.kind).toBe(kind);
    expect(figure?.values).toContain(value);
  });
});
