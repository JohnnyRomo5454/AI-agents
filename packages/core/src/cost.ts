import { AppError, type ModelPrice, type TokenUsage } from "@ai-agents/contracts";
import { z } from "zod";

const usdPerMillion = z.number().nonnegative();

/** Prices by model name, as they are written in the configuration. */
export const modelPricesSchema = z.record(
  z.string().min(1),
  z.strictObject({ input: usdPerMillion, cachedInput: usdPerMillion, output: usdPerMillion }),
);

export type ModelPrices = Readonly<Record<string, ModelPrice>>;

/** A model without a price is an error, not a free model: its spending could not be limited. */
export function priceOf(prices: ModelPrices, model: string): ModelPrice {
  const price = Object.hasOwn(prices, model) ? prices[model] : undefined;
  if (price === undefined) throw new AppError("not_found", `There is no price for the model "${model}"`);
  return price;
}

export const NO_USAGE: Readonly<TokenUsage> = Object.freeze({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 });

export function addUsage(a: Readonly<TokenUsage>, b: Readonly<TokenUsage>): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
  };
}

const isCount = (value: number): boolean => Number.isInteger(value) && value >= 0;

/**
 * Cached tokens are part of `inputTokens` and are charged once, at their own price.
 * More cached than input means that an adapter reports them apart: failing is better than charging too little.
 */
export function costUsd(usage: Readonly<TokenUsage>, price: ModelPrice): number {
  const { inputTokens, outputTokens, cachedInputTokens } = usage;
  if (![inputTokens, outputTokens, cachedInputTokens].every(isCount) || cachedInputTokens > inputTokens) {
    throw new AppError("invalid_input", `Token usage that cannot be real: ${JSON.stringify(usage)}`);
  }
  const fresh = inputTokens - cachedInputTokens;
  return (fresh * price.input + cachedInputTokens * price.cachedInput + outputTokens * price.output) / 1_000_000;
}
