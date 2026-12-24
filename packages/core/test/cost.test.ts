import { AppError } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { NO_USAGE, addUsage, costUsd, modelPricesSchema, priceOf } from "../src/index.ts";

const price = { input: 4, cachedInput: 0.4, output: 20 };

describe("costUsd", () => {
  it("charges input and output at their own price", () => {
    expect(costUsd({ inputTokens: 1_000_000, outputTokens: 500_000, cachedInputTokens: 0 }, price)).toBeCloseTo(14, 10);
  });

  it("charges cached tokens once, at the cached price", () => {
    expect(costUsd({ inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 900_000 }, price)).toBeCloseTo(0.76, 10);
    expect(costUsd({ inputTokens: 1000, outputTokens: 0, cachedInputTokens: 1000 }, price)).toBeCloseTo(0.0004, 10);
  });

  it("charges what was written to the cache at its own price, once", () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 600_000, cacheWriteTokens: 300_000 };
    // 100k new at 4, 600k read at 0.4, 300k written at 5.
    expect(costUsd(usage, { ...price, cacheWrite: 5 })).toBeCloseTo(0.4 + 0.24 + 1.5, 10);
    expect(costUsd(usage, price), "without a price of its own, as new input").toBeCloseTo(1.6 + 0.24, 10);
  });

  it("charges the whole of a long prompt at the long prices, and not one token sooner", () => {
    const tiered = { ...price, longPrompt: { overInputTokens: 100_000, input: 20, cachedInput: 2, output: 100 } };
    expect(costUsd({ inputTokens: 100_000, outputTokens: 1000, cachedInputTokens: 0 }, tiered)).toBeCloseTo(0.4 + 0.02, 10);
    expect(costUsd({ inputTokens: 100_001, outputTokens: 1000, cachedInputTokens: 1 }, tiered)).toBeCloseTo(2 + 0.000002 + 0.1, 10);
  });

  it("costs nothing when nothing was used", () => {
    expect(costUsd(NO_USAGE, price)).toBe(0);
  });

  it.each([
    { inputTokens: 10, outputTokens: 0, cachedInputTokens: 11 },
    { inputTokens: -1, outputTokens: 0, cachedInputTokens: 0 },
    { inputTokens: Number.NaN, outputTokens: 0, cachedInputTokens: 0 },
    { inputTokens: 10, outputTokens: 0, cachedInputTokens: 6, cacheWriteTokens: 5 },
    { inputTokens: 10, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: -1 },
  ])("rejects usage that cannot be real: %o", (usage) => {
    expect(() => costUsd(usage, price)).toThrow(AppError);
  });
});

describe("prices", () => {
  it("never treats an unknown model as free", () => {
    expect(priceOf({ demo: price }, "demo")).toBe(price);
    expect(() => priceOf({ demo: price }, "other")).toThrow('no price for the model "other"');
    expect(() => priceOf({}, "toString")).toThrow(AppError);
  });

  it("rejects negative or incomplete prices in the configuration", () => {
    expect(modelPricesSchema.safeParse({ demo: price }).success).toBe(true);
    expect(modelPricesSchema.safeParse({ demo: { ...price, output: -1 } }).success).toBe(false);
    expect(modelPricesSchema.safeParse({ demo: { input: 1, output: 1 } }).success).toBe(false);
  });

  it("accepts the two extra prices, and rejects half of a long one", () => {
    const longPrompt = { overInputTokens: 100_000, input: 20, cachedInput: 2, output: 100 };
    expect(modelPricesSchema.safeParse({ demo: { ...price, cacheWrite: 5, longPrompt } }).success).toBe(true);
    expect(modelPricesSchema.safeParse({ demo: { ...price, longPrompt: { input: 20 } } }).success).toBe(false);
  });

  it("adds what was written to the cache only when some step did", () => {
    const step = { inputTokens: 10, outputTokens: 5, cachedInputTokens: 2 };
    expect(addUsage(step, { ...step, cacheWriteTokens: 3 })).toEqual({ inputTokens: 20, outputTokens: 10, cachedInputTokens: 4, cacheWriteTokens: 3 });
  });

  it("adds the usage of several steps", () => {
    const step = { inputTokens: 10, outputTokens: 5, cachedInputTokens: 2 };
    expect(addUsage(addUsage(NO_USAGE, step), step)).toEqual({ inputTokens: 20, outputTokens: 10, cachedInputTokens: 4 });
  });
});
