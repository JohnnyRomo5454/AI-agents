import { describe, expect, it } from "vitest";
import { diffLines } from "../src/screens/diff.ts";
import { marksOf } from "../src/screens/marks.ts";
import { withoutMarks } from "../src/screens/preview.ts";
import { ceiling, daysBetween } from "../src/ui/scale.ts";

/** A page where one point of the file is one pixel. */
const place = (transform: number[]): number[] => transform;
const piece = (str: string, x: number) => ({ str, width: 50, height: 10, transform: [10, 0, 0, 10, x, 100] });

describe("the words that a value was read from", () => {
  it("are found across the pieces of a PDF, whatever its spaces and capitals", () => {
    const marks = marksOf([piece("Total ", 0), { type: "beginMarkedContent" }, piece("due: 90", 60), piece("USD", 130)], "TOTAL   Due: 90", place, 1);
    expect(marks.map(({ x }) => x)).toEqual([-2, 58]);
  });

  it("mark nothing when they are not on the page, or there are none", () => {
    expect(marksOf([piece("Total", 0)], "Subtotal", place, 1)).toEqual([]);
    expect(marksOf([piece("Total", 0)], "  ", place, 1)).toEqual([]);
  });
});

describe("the comparison of two versions", () => {
  it("says which lines left and which arrived", () => {
    expect(diffLines("one\ntwo\nthree", "one\n2\nthree\nfour")).toEqual([
      { kind: "same", text: "one" },
      { kind: "removed", text: "two" },
      { kind: "added", text: "2" },
      { kind: "same", text: "three" },
      { kind: "added", text: "four" },
    ]);
  });
});

describe("the axis of a chart", () => {
  it("ends in a round number above the largest value", () => {
    expect([ceiling(0), ceiling(0.21), ceiling(3), ceiling(8), ceiling(100)]).toEqual([1, 0.25, 5, 10, 100]);
  });

  it("has every day, also the ones when nothing happened", () => {
    expect(daysBetween("2026-02-27T23:00:00.000Z", "2026-03-01")).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
  });
});

describe("the message shown in the list", () => {
  it("has no numbers of citations, and keeps everything else", () => {
    expect(withoutMarks("A deep clean is $265 [7]. We work until 6 PM [12][3].")).toBe("A deep clean is $265. We work until 6 PM.");
    expect(withoutMarks("Order [BH-1042], 3 bedrooms [today]")).toBe("Order [BH-1042], 3 bedrooms [today]");
  });
});
