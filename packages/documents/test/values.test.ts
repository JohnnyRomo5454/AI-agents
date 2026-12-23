import { describe, expect, it } from "vitest";
import { contains, currenciesIn, dateOrder, numberFormat, parseCheckbox, parseCurrency, parseDate, parseNumber, parseYesNo } from "../src/index.ts";

describe("numbers", () => {
  it.each([
    ["1.234,56", undefined, 1234.56],
    ["1,234.56", undefined, 1234.56],
    ["1 234,56", undefined, 1234.56],
    ["€1.234,00", undefined, 1234],
    ["USD 12.5", undefined, 12.5],
    ["(12.50)", undefined, -12.5],
    ["-27.00", undefined, -27],
    ["27,00-", undefined, -27],
    ["12", undefined, 12],
    ["0,125", undefined, 0.125],
    ["1,234,567", undefined, 1234567],
    ["1,234", ".", 1234],
    ["1,234", ",", 1.234],
    ["1.234", ",", 1234],
  ] as const)("%o with %o is %o", (raw, format, value) => expect(parseNumber(raw, format)).toBe(value));

  it.each(["1,234", "1.234", "12.34.56", "1,23,4", "twelve", "", "1.234,56,7", "12,,3"])("%o is a doubt, or not a number", (raw) => expect(parseNumber(raw)).toBeUndefined());

  it("takes the decimal sign from the other amounts of the document", () => {
    expect(numberFormat(["Total 1.234,50"])).toBe(",");
    expect(numberFormat(["Price 3.50", "Total 1,203.50"])).toBe(".");
    expect(numberFormat(["3.50 and 3,50"])).toBeUndefined();
    expect(numberFormat(["Quantity 1,000"])).toBeUndefined();
    // Dates and phones are not amounts.
    expect(numberFormat(["15.03.2026 and 512.555.0142"])).toBeUndefined();
  });
});

describe("dates", () => {
  it.each(["2026-03-15", "March 15, 2026", "15 March 2026", "15 de marzo de 2026", "15/03/2026", "03/15/2026", "15.03.26", "15th Mar 2026"])("%o is one day", (raw) =>
    expect(parseDate(raw)).toEqual({ date: "2026-03-15" }),
  );

  it("does not guess between the two readings of 03/04/2026", () => {
    expect(parseDate("03/04/2026")).toEqual({ either: ["2026-04-03", "2026-03-04"] });
    expect(parseDate("03/04/2026", "dmy")).toEqual({ date: "2026-04-03" });
    expect(parseDate("03/04/2026", "mdy")).toEqual({ date: "2026-03-04" });
    expect(parseDate("04/04/2026")).toEqual({ date: "2026-04-04" });
  });

  it.each(["31/02/2026", "2026-13-01", "next week", "15/03", "15 Marz 2026"])("%o is not a date", (raw) => expect(parseDate(raw)).toBeUndefined());

  it("learns the order from another date of the document", () => {
    expect(dateOrder(["Date 25/03/2026", "Due 03/04/2026"])).toBe("dmy");
    expect(dateOrder(["Date 03/25/2026"])).toBe("mdy");
    expect(dateOrder(["25/03/2026 and 03/25/2026"])).toBeUndefined();
    expect(dateOrder(["03/04/2026"])).toBeUndefined();
  });
});

describe("currencies, boxes and clauses", () => {
  it("knows a code and a sign, and asks the business what $ means", () => {
    expect([parseCurrency("Total: 5 EUR"), parseCurrency("€5"), parseCurrency("US$ 5"), parseCurrency("$5", "MXN"), parseCurrency("$5")]).toEqual(["EUR", "EUR", "USD", "MXN", undefined]);
    expect(currenciesIn("100 EUR (USD 108)")).toEqual(["USD", "EUR"]);
    expect(currenciesIn("€100")).toEqual(["EUR"]);
    expect(currenciesIn("$100 and a penny")).toEqual([]);
  });

  it("reads boxes, also as a camera sees them", () => {
    expect(["[X]", "[x]", "☒", "✓", "[ x ]", "Sí"].map(parseCheckbox)).toEqual(Array(6).fill(true));
    expect(["[ ]", "[]", "☐", "No"].map(parseCheckbox)).toEqual(Array(4).fill(false));
    expect(parseCheckbox("maybe")).toBeUndefined();
  });

  it("tells a contract that renews from one that does not", () => {
    expect(parseYesNo("This agreement renews automatically each year.")).toBe(true);
    expect(parseYesNo("Este contrato se renueva automáticamente.")).toBe(true);
    expect(parseYesNo("This agreement does not renew automatically.")).toBe(false);
    expect(parseYesNo("El contrato no se renueva.")).toBe(false);
    expect(parseYesNo("It renews only if both sign.")).toBe(false);
    expect(parseYesNo("The parties may talk about a renewal.")).toBeUndefined();
  });
});

describe("what is in a text", () => {
  it.each([
    ["Total: 12.00", "12.00", true],
    ["TOTAL   12.00", "total 12.00", true],
    ["Total: 12.50", "12", false],
    ["Total: 1,200.00", "200.00", false],
    ["Balance -50", "50", false],
    ["Acme Supplies", "Acme", true],
    ["taxi fare", "tax", false],
    ["Factura No. F-1", "factura", true],
    ["Total 12", "", false],
  ])("%o has %o: %o", (whole, part, expected) => expect(contains(whole, part)).toBe(expected));
});
