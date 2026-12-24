import { describe, expect, it } from "vitest";
import { MockEmbeddings, MockModel, providerPrices } from "../src/index.ts";
import { smoke } from "../src/smoke.ts";

const prices = { ...providerPrices(), "mock-1": { input: 1, cachedInput: 0.1, output: 10 }, "mock-embeddings-1": { input: 1, cachedInput: 1, output: 0 } };
const tiers = { smart: "mock-1", fast: "mock-1" };
const good = () =>
  MockModel.script([
    { text: "Hello." },
    { text: "Hello." },
    { calls: [{ name: "find_slots", input: { day: "tuesday" } }] },
    { text: '{"day":"Tuesday"}' },
    { text: "White." },
    { text: "4471" },
  ]);

describe("the smoke test", () => {
  const run = async (model: MockModel, capUsd: number) => {
    const lines: string[] = [];
    const embeddings = new MockEmbeddings();
    const all = { ...prices, [embeddings.model]: { input: 1, cachedInput: 1, output: 0 } };
    const result = await smoke({ model, tiers, embeddings, prices: all, capUsd, print: (line) => lines.push(line) });
    return { result, lines, model };
  };

  it("makes one call for each promise and adds up what it cost", async () => {
    const { result, model } = await run(good(), 1);
    expect(result.failed).toEqual([]);
    expect(result.passed).toEqual(["text", "text with the smart tier", "tools", "output with a schema", "an image", "a PDF", "embeddings"]);
    expect(result.spentUsd).toBeGreaterThan(0);
    expect(model.requests.at(-1)?.messages[0]).toMatchObject({ parts: [{ type: "text" }, { mediaType: "application/pdf" }] });
  });

  it("does not make a call that could pass the limit", async () => {
    const { result, model, lines } = await run(good(), 0.001);
    expect(model.requests).toEqual([]);
    expect(result.skipped).toContain("text");
    expect(result.spentUsd).toBeLessThanOrEqual(0.001);
    expect(lines.join("\n")).toContain("not run");
  });

  it("says what failed and counts it as if it had been charged", async () => {
    const { result } = await run(MockModel.script([{ cut: "Hel" }, { text: "" }]), 1);
    expect(result.failed.slice(0, 2)).toEqual(["text", "text with the smart tier"]);
    expect(result.spentUsd).toBeGreaterThan(0);
  });
});
