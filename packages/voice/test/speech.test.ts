import { readFigures } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { atTime, firstSentences, forSpeech, sayDate, sayMoney, sayNumber, sayOptions, sayPhone, sayTime, spellEmail } from "../src/speech.ts";

describe("numbers and money", () => {
  it.each([
    [0, "zero", "cero"],
    [15, "fifteen", "quince"],
    [50, "fifty", "cincuenta"],
    [21, "twenty-one", "veintiuno"],
    [38, "thirty-eight", "treinta y ocho"],
    [100, "one hundred", "cien"],
    [265, "two hundred sixty-five", "doscientos sesenta y cinco"],
    [1000, "one thousand", "mil"],
    [21_500, "twenty-one thousand five hundred", "veintiún mil quinientos"],
    [999_999, "nine hundred ninety-nine thousand nine hundred ninety-nine", "novecientos noventa y nueve mil novecientos noventa y nueve"],
    [2.5, "two point five", "dos punto cinco"],
  ])("%d", (value, en, es) => expect([sayNumber(value, "en"), sayNumber(value, "es")]).toEqual([en, es]));

  it.each([
    [1, "one dollar", "un dólar"],
    [21, "twenty-one dollars", "veintiún dólares"],
    [120, "one hundred twenty dollars", "ciento veinte dólares"],
    [38.5, "thirty-eight dollars and fifty cents", "treinta y ocho dólares con cincuenta centavos"],
    [0.01, "one cent", "un centavo"],
    [0, "zero dollars", "cero dólares"],
  ])("$%d", (amount, en, es) => expect([sayMoney(amount, "en"), sayMoney(amount, "es")]).toEqual([en, es]));
});

describe("dates and times", () => {
  it.each([
    ["2026-07-21", "Tuesday, July twenty-first", "martes veintiuno de julio"],
    ["2026-05-01", "Friday, May first", "viernes primero de mayo"],
    ["2026-08-30", "Sunday, August thirtieth", "domingo treinta de agosto"],
    ["2027-01-04", "Monday, January fourth, twenty twenty-seven", "lunes cuatro de enero de dos mil veintisiete"],
  ])("%s", (date, en, es) => expect([sayDate(date, "en", "2026-07-20"), sayDate(date, "es", "2026-07-20")]).toEqual([en, es]));

  it.each([
    ["09:00", "nine in the morning", "nueve de la mañana"],
    ["15:30", "three thirty in the afternoon", "tres y media de la tarde"],
    ["13:15", "one fifteen in the afternoon", "una y cuarto de la tarde"],
    ["19:00", "seven in the evening", "siete de la tarde"],
    ["21:05", "nine oh five at night", "nueve y cinco de la noche"],
    ["12:00", "noon", "doce del mediodía"],
    ["00:00", "midnight", "doce de la noche"],
    ["12:30", "twelve thirty in the afternoon", "doce y media de la tarde"],
  ])("%s", (time, en, es) => expect([sayTime(time, "en"), sayTime(time, "es")]).toEqual([en, es]));

  it("says each day once and never more than three options", () => {
    const options = ["09:00", "11:00"].map((time) => ({ date: "2026-07-21", time })).concat({ date: "2026-07-22", time: "13:00" }, { date: "2026-07-23", time: "14:00" });
    expect(sayOptions(options, "en")).toBe("Tuesday, July twenty-first, at nine in the morning or at eleven in the morning; or Wednesday, July twenty-second, at one in the afternoon");
    expect(sayOptions(options, "es")).toBe("martes veintiuno de julio a las nueve de la mañana o a las once de la mañana; o miércoles veintidós de julio a la una de la tarde");
    expect(sayOptions([], "en")).toBe("");
  });

  it("can be read back exactly by the code that checks what was heard", () => {
    for (const language of ["en", "es"] as const) {
      for (let minutes = 0; minutes < 24 * 60; minutes += 5) {
        const time = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
        const said = language === "es" ? `el ${sayDate("2026-07-21", "es")} ${atTime(time, "es")}` : `on ${sayDate("2026-07-21", "en")} ${atTime(time, "en")}`;
        const figures = readFigures(said).figures;
        expect(figures.find(({ kind }) => kind === "date")?.values, said).toEqual(["*-07-21"]);
        expect(figures.findLast(({ kind }) => kind === "time")?.values, said).toEqual([time]);
      }
    }
  });
});

describe("what is easy to mistake", () => {
  it("repeats a phone in groups", () => {
    expect(sayPhone("+1 (512) 555-0142", "en")).toBe("five one two, five five five, zero one four two");
    expect(sayPhone("555-0100", "es")).toBe("cinco cinco cinco, cero uno cero cero");
  });
  it("spells an email", () => {
    expect(spellEmail("laura.g-1@example.test", "en")).toBe("L, A, U, R, A, dot, G, dash, one, at, example, dot, test");
    expect(spellEmail("ana_b@casa.test", "es")).toBe("A, N, A, guion bajo, B, arroba, C, A, S, A, punto, test");
  });
});

describe("any text", () => {
  it.each([
    ["en", "We open at noon [104].", "We open at noon."],
    ["en", "A deep cleaning costs **$265** [1]. It takes about 4 hours.", "A deep cleaning costs two hundred sixty-five dollars. It takes about four hours."],
    ["en", "We open:\n- Monday to Friday: 8:00 am to 6:00 pm\n- Saturday: 9:00 am to 2:00 pm", "We open: Monday to Friday: eight in the morning to six in the evening. Saturday: nine in the morning to two in the afternoon"],
    ["es", "Abrimos de 8:00 a 18:00 y el sábado hasta las 14:00.", "Abrimos de las ocho de la mañana a las seis de la tarde y el sábado hasta las dos de la tarde."],
    ["en", "Call 555-0100 or see https://bright-home.test/prices?a=1", "Call five five five, zero one zero zero or see our website"],
    ["en", "See [our prices](https://bright-home.test) & call.", "See our prices and call."],
    ["es", "Descuento del 10% en 5-7 días, código BH-204.", "Descuento del diez por ciento en cinco a siete días, código B H, dos cero cuatro."],
    ["en", "The insurance pays up to $5,000 for each accident, $58 per hour.", "The insurance pays up to five thousand dollars for each accident, fifty-eight dollars per hour."],
    ["en", "Write to laura@example.test on 2026-07-21", "Write to L, A, U, R, A, at, example, dot, test on Tuesday, July twenty-first"],
  ] as const)("%s: %s", (language, text, expected) => expect(forSpeech(text, language)).toBe(expected));

  it("never leaves a symbol or a digit, whatever arrives", () => {
    const strange = "# Title\n1) A|B — 3rd {x} <b>9</b> 100% $5/hr a_b *c* `d` \\ ~ 12/07 +1 (512) 555-0142 €20 x@y.test 7:5 99:99 1.234.567 $1,2";
    for (const language of ["en", "es"] as const) expect(forSpeech(strange, language)).not.toMatch(/[\d*_#`~<>[\]{}|\\/$%@+]/);
  });

  it("keeps whole sentences", () => {
    expect(firstSentences("One is short. Two is longer than that. Three.", 30)).toBe("One is short.");
    expect(firstSentences("A single sentence that does not fit.", 5)).toBe("A single sentence that does not fit.");
  });
});
