import type { ModelPrice, ModelRequest, TokenUsage } from "@ai-agents/contracts";
import { NO_USAGE, addUsage, costUsd, priceOf, ratesFor, type Logger, type ModelPrices } from "@ai-agents/core";

/** Real text has about four characters per token in English and fewer in Spanish. Low on purpose: it is a limit. */
const CHARS_PER_TOKEN = 3;
/** An image or a short PDF. Its base64 length says nothing about its tokens. */
const TOKENS_PER_FILE = 3000;
/** With less than this, an answer would be cut in the middle of a sentence. */
const MIN_OUTPUT_TOKENS = 100;

const tokensIn = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);

export function estimateInputTokens({ system, messages, tools = [] }: Omit<ModelRequest, "maxOutputTokens">): number {
  let files = 0;
  const text = JSON.stringify(messages, (key, value: unknown) => {
    if (key !== "base64") return value;
    files++;
    return "";
  });
  return tokensIn(system) + tokensIn(text) + tokensIn(JSON.stringify(tools)) + files * TOKENS_PER_FILE;
}

export interface Quote {
  /** The most that the call can use without passing the limit. */
  maxOutputTokens: number;
  estimatedUsd: number;
  inputTokens: number;
}

/** What one run has spent and how much it can still spend. */
export class Spending {
  usage: TokenUsage = { ...NO_USAGE };
  costUsd = 0;
  readonly #limitUsd: number;
  readonly #prices: ModelPrices;
  readonly #expected: ModelPrice;
  readonly #logger: Logger;

  constructor(options: { limitUsd: number; prices: ModelPrices; expectedModel: string; logger: Logger }) {
    this.#limitUsd = options.limitUsd;
    this.#prices = options.prices;
    this.#expected = priceOf(options.prices, options.expectedModel);
    this.#logger = options.logger;
  }

  /** Before a call. Undefined when a useful answer does not fit in what is left. */
  quote(request: Omit<ModelRequest, "maxOutputTokens">, wantedOutputTokens: number): Quote | undefined {
    const inputTokens = estimateInputTokens(request);
    const { input, output } = ratesFor(this.#expected, inputTokens);
    const leftForOutput = this.#limitUsd - this.costUsd - (inputTokens * input) / 1_000_000;
    if (leftForOutput < 0) return undefined;
    const affordable = output === 0 ? wantedOutputTokens : Math.floor((leftForOutput * 1_000_000) / output);
    const maxOutputTokens = Math.min(wantedOutputTokens, affordable);
    if (maxOutputTokens < Math.min(MIN_OUTPUT_TOKENS, wantedOutputTokens)) return undefined;
    return {
      inputTokens,
      maxOutputTokens,
      estimatedUsd: costUsd({ inputTokens, outputTokens: maxOutputTokens, cachedInputTokens: 0 }, this.#expected),
    };
  }

  /** After a call that ended: the real numbers. Returns its cost. */
  charge(usage: TokenUsage, model: string): number {
    return this.#add(usage, this.#priceFor(model));
  }

  /** After a call that broke halfway, which the provider charges and does not report. */
  chargeEstimate(inputTokens: number, received: string): number {
    return this.#add({ inputTokens, outputTokens: tokensIn(received), cachedInputTokens: 0 }, this.#expected);
  }

  #priceFor(model: string): ModelPrice {
    if (Object.hasOwn(this.#prices, model)) return priceOf(this.#prices, model);
    // The answer is already paid for. Losing it would not save the money, but somebody must add the price.
    this.#logger.error("Model without a price: the expected one was used", { model });
    return this.#expected;
  }

  #add(usage: TokenUsage, price: ModelPrice): number {
    const cost = costUsd(usage, price);
    this.usage = addUsage(this.usage, usage);
    this.costUsd += cost;
    return cost;
  }
}
