import { describe, expect, it } from "vitest";
import { toPieces } from "../src/chunk.ts";
import { completeQuestion } from "../src/follow-up.ts";
import type { Block } from "../src/read/blocks.ts";
import { askedWords, indexedWords } from "../src/words.ts";

const heading = (text: string, level = 1): Block => ({ type: "heading", text, level });
const text = (words: string, page?: number): Block => ({ type: "text", text: words, ...(page === undefined ? {} : { page }) });

describe("pieces of a document", () => {
  it("follow its titles, and each one knows its path", () => {
    expect(toPieces([heading("Policy"), text("General."), heading("Refunds", 2), text("In 5 days."), text("Always."), heading("Exceptions", 3), text("None."), heading("Contact"), text("Call us.")])).toEqual([
      { headingPath: "Policy", locator: "Policy", text: "General." },
      { headingPath: "Policy > Refunds", locator: "Policy > Refunds", text: "In 5 days.\n\nAlways." },
      { headingPath: "Policy > Refunds > Exceptions", locator: "Policy > Refunds > Exceptions", text: "None." },
      { headingPath: "Contact", locator: "Contact", text: "Call us." },
    ]);
  });

  it("a title with nothing below says something too", () => {
    expect(toPieces([heading("We do not work on Sundays"), heading("Prices"), text("From $30.")]).map((piece) => piece.text)).toEqual(["We do not work on Sundays", "From $30."]);
  });

  it("each row of a table keeps its titles, also when the table is long", () => {
    const rows = Array.from({ length: 100 }, (_, index) => ({ cells: [`Service ${index}`, `$${index}`], line: index + 2 }));
    const pieces = toPieces([{ type: "table", header: ["Name", "Price"], rows }]);
    expect(pieces.length).toBeGreaterThan(4);
    const lines = pieces.flatMap((piece) => piece.text.split("\n"));
    expect(lines).toEqual(rows.map(({ cells }) => `Name: ${cells[0]} | Price: ${cells[1]}`));
    expect(pieces.every((piece) => piece.text.length <= 600)).toBe(true);
    expect(pieces[0]?.locator).toMatch(/^rows 2–\d+$/);
  });

  it("each question is a piece, however short", () => {
    expect(toPieces([{ type: "faq", question: "¿Abren hoy?", answer: "Sí, hasta las 6." }, { type: "faq", question: "¿Y los domingos?", answer: "No, los domingos no." }])).toEqual([
      { headingPath: "", locator: "pregunta 1", text: "¿Abren hoy?\nSí, hasta las 6." },
      { headingPath: "", locator: "pregunta 2", text: "¿Y los domingos?\nNo, los domingos no." },
    ]);
  });

  it("a long text is cut between sentences and says its pages; nothing is lost", () => {
    const sentences = Array.from({ length: 60 }, (_, index) => `This is the sentence number ${index} of a long text.`);
    const pieces = toPieces([text(sentences.slice(0, 30).join(" "), 1), text(sentences.slice(30).join(" "), 2)]);
    expect(pieces.every((piece) => piece.text.length <= 1000 && piece.text.endsWith("."))).toBe(true);
    expect(pieces.map((piece) => piece.text).join(" ").replace(/\s+/g, " ")).toBe(sentences.join(" "));
    expect(pieces.map(({ locator }) => locator)).toEqual(expect.arrayContaining(["page 1", "page 2"]));
    // Without spaces there is no better place.
    expect(toPieces([text("x".repeat(2500))]).map((piece) => piece.text.length)).toEqual([1000, 1000, 500]);
  });

  it("what introduces a list goes with each of its pieces", () => {
    const pieces = toPieces([text("It does not cover:"), { type: "list", items: Array.from({ length: 40 }, (_, index) => `Damage of the type number ${index}, with its long name`) }]);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.every((piece) => piece.text.startsWith("It does not cover:\n"))).toBe(true);
  });
});

describe("words", () => {
  it("finds a code however it is written", () => {
    const indexed = indexedWords("Code: BH-204").split(" ");
    for (const written of ["BH-204", "bh204", "bh 204", "BH_204"]) {
      const asked = askedWords(`What is ${written}?`);
      expect(asked.every((word) => indexed.includes(word)), written).toBe(true);
      expect(asked, written).not.toEqual([]);
    }
  });

  it("without accents, and with numbers as people write them", () => {
    expect(askedWords("¿Cuánto cuesta la LIMPIEZA de tres baños?")).toEqual(["cuesta", "limpieza", "3", "banos"]);
    expect(indexedWords("Cuesta $1,200 o 12.50")).toBe(indexedWords("Cuesta $1.200 o 12,50"));
  });
});

describe("a question that depends on the ones before", () => {
  const { text: complete } = { text: (question: string, ...before: string[]) => completeQuestion(question, before).text };

  it.each([
    ["¿y los domingos?", ["¿A qué hora abren los sábados?"], "¿A qué hora abren los sábados? ¿y los domingos?"],
    ["And on holidays?", ["When do you open on Monday?", "and on Sundays?"], "When do you open on Monday? And on holidays?"],
    ["How much is it?", ["Do you clean ovens?"], "Do you clean ovens? How much is it?"],
    ["What about the windows?", ["How much is the oven cleaning?"], "How much is the oven cleaning? What about the windows?"],
  ])("%s", (question, before, expected) => {
    expect(complete(question, ...before)).toBe(expected);
  });

  it("does not touch the ones that are clear, nor invents a context", () => {
    expect(complete("What is the warranty of a repair?", "Do you clean ovens?")).toBe("What is the warranty of a repair?");
    expect(complete("¿y los domingos?")).toBe("¿y los domingos?");
    expect(complete("And how much does the deep cleaning of three bedrooms cost?", "Hello")).toBe("And how much does the deep cleaning of three bedrooms cost?");
  });

  it("what was asked before counts less", () => {
    expect(completeQuestion("¿y los domingos?", ["¿A qué hora abren la oficina los sábados?"]).words).toEqual([
      { word: "domingos", weight: 1 },
      ...["hora", "abren", "oficina", "sabados"].map((word) => ({ word, weight: 0.4 })),
    ]);
  });
});
