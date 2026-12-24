import { readFileSync } from "node:fs";
import { costUsd } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { PROVIDER_NAMES, providerPrices, smartModelOf } from "../src/index.ts";

const doc = readFileSync(new URL("../../../docs/providers.md", import.meta.url), "utf8");
const prices = providerPrices();

/** The conversation of the worked example: six calls, and a beginning of 4,000 tokens that is cached after the first one. */
const calls = [
  { inputTokens: 6000, outputTokens: 300, cachedInputTokens: 0, cacheWriteTokens: 4000 },
  ...Array.from({ length: 5 }, () => ({ inputTokens: 6000, outputTokens: 300, cachedInputTokens: 4000 })),
];

describe("docs/providers.md", () => {
  it.each(PROVIDER_NAMES)("says what the example costs with %s, at the prices of the file", (name) => {
    const model = smartModelOf(name);
    const price = prices[model];
    if (price === undefined) throw new Error(`No price for ${model}`);
    const month = 1000 * calls.reduce((total, usage) => total + costUsd(usage, price), 0);
    expect(doc).toContain(`| \`${model}\` | $${price.input} | $${price.cachedInput} | $${price.output} | $${month.toFixed(2)} |`);
  });
});
