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

  it("costs nothing when nothing was used", () => {
    expect(costUsd(NO_USAGE, price)).toBe(0);
  });

  it.each([
    { inputTokens: 10, outputTokens: 0, cachedInputTokens: 11 },
    { inputTokens: -1, outputTokens: 0, cachedInputTokens: 0 },
    { inputTokens: Number.NaN, outputTokens: 0, cachedInputTokens: 0 },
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

  it("adds the usage of several steps", () => {
    const step = { inputTokens: 10, outputTokens: 5, cachedInputTokens: 2 };
    expect(addUsage(addUsage(NO_USAGE, step), step)).toEqual({ inputTokens: 20, outputTokens: 10, cachedInputTokens: 4 });
  });
});
