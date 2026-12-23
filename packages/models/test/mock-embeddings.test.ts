import { describe, expect, it } from "vitest";
import { MockEmbeddings } from "../src/index.ts";
import { cosineSimilarity } from "../src/testing/index.ts";

async function similarity(a: string, b: string, embeddings = new MockEmbeddings()): Promise<number> {
  const {
    vectors: [first = [], second = []],
  } = await embeddings.embed([a, b], "document");
  return cosineSimilarity(first, second);
}

describe("MockEmbeddings", () => {
  it("is deterministic, and the same for a document and a question", async () => {
    const document = await new MockEmbeddings().embed(["Refund policy"], "document");
    const query = await new MockEmbeddings().embed(["Refund policy"], "query");
    expect(query).toEqual(document);
  });

  it("does not care about case, accents or word order", async () => {
    expect(await similarity("Política de cancelación", "CANCELACION politica")).toBeCloseTo(1, 10);
  });

  it("finds typos and plurals close, and other subjects far", async () => {
    const typo = await similarity("window cleaning", "windows cleanning");
    expect(typo).toBeGreaterThan(0.4);
    expect(await similarity("window cleaning", "parking permits")).toBeLessThan(0.2);
  });

  it("knows a few synonyms, also between languages, and accepts more", async () => {
    expect(await similarity("How much is the fee?", "¿Cuál es el precio?")).toBeGreaterThan(0.5);
    const custom = new MockEmbeddings({ synonyms: [["sofa", "couch"]] });
    expect(await similarity("couch", "sofá", custom)).toBeCloseTo(1, 10);
  });

  it("does not understand meaning, as its documentation says", async () => {
    expect(await similarity("We open on Sundays", "We never open on Sundays")).toBeGreaterThan(0.7);
    expect(await similarity("Pets are welcome", "You can bring your dog")).toBeLessThan(0.2);
  });

  it("gives a usable vector to a text without words, and rejects impossible sizes", async () => {
    const {
      vectors: [vector = []],
    } = await new MockEmbeddings().embed(["???"], "query");
    expect(Math.hypot(...vector)).toBeCloseTo(1, 10);
    expect(() => new MockEmbeddings({ dimensions: 1.5 })).toThrow("dimensions");
    expect(new MockEmbeddings({ dimensions: 64 }).model).not.toBe(new MockEmbeddings().model);
  });
});
