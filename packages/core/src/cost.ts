import { AppError, type ModelPrice, type TokenRates, type TokenUsage } from "@ai-agents/contracts";
import { z } from "zod";

const usdPerMillion = z.number().nonnegative();

const rates = { input: usdPerMillion, cachedInput: usdPerMillion, output: usdPerMillion, cacheWrite: usdPerMillion.exactOptional() };

/** Prices by model name, as they are written in the configuration. */
export const modelPricesSchema = z.record(
  z.string().min(1),
  z.strictObject({ ...rates, longPrompt: z.strictObject({ ...rates, overInputTokens: z.int().positive() }).exactOptional() }),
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
  const written = (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0);
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
    ...(written === 0 ? {} : { cacheWriteTokens: written }),
  };
}

/** The rates that apply to a request with that much input. */
export const ratesFor = (price: ModelPrice, inputTokens: number): TokenRates =>
  price.longPrompt !== undefined && inputTokens > price.longPrompt.overInputTokens ? price.longPrompt : price;

const isCount = (value: number): boolean => Number.isInteger(value) && value >= 0;

/**
 * Tokens read from and written to the cache are part of `inputTokens` and are charged once, at their own price.
 * More of them than input means that an adapter reports them apart: failing is better than charging too little.
 */
export function costUsd(usage: Readonly<TokenUsage>, price: ModelPrice): number {
  const { inputTokens, outputTokens, cachedInputTokens, cacheWriteTokens = 0 } = usage;
  if (![inputTokens, outputTokens, cachedInputTokens, cacheWriteTokens].every(isCount) || cachedInputTokens + cacheWriteTokens > inputTokens) {
    throw new AppError("invalid_input", `Token usage that cannot be real: ${JSON.stringify(usage)}`);
  }
  const { input, cachedInput, output, cacheWrite = input } = ratesFor(price, inputTokens);
  const fresh = inputTokens - cachedInputTokens - cacheWriteTokens;
  return (fresh * input + cachedInputTokens * cachedInput + cacheWriteTokens * cacheWrite + outputTokens * output) / 1_000_000;
}
