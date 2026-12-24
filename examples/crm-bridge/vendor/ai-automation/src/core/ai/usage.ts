import type { AiOperation, AiUsage, TokenUsage } from "./types.ts";

const empty = (): TokenUsage => ({ calls: 0, inputTokens: 0, outputTokens: 0 });

/** Adds up the tokens of each call. Every adapter owns one. */
export class UsageMeter {
  readonly #byOperation: Record<AiOperation, TokenUsage> = {
    classify: empty(),
    extract: empty(),
    summarize: empty(),
    draft: empty(),
    step: empty(),
  };

  record(operation: AiOperation, inputTokens: number, outputTokens: number): void {
    const entry = this.#byOperation[operation];
    entry.calls += 1;
    entry.inputTokens += inputTokens;
    entry.outputTokens += outputTokens;
  }

  totals(): AiUsage {
    const total = empty();
    for (const entry of Object.values(this.#byOperation)) {
      total.calls += entry.calls;
      total.inputTokens += entry.inputTokens;
      total.outputTokens += entry.outputTokens;
    }
    return { ...total, byOperation: structuredClone(this.#byOperation) };
  }
}

/** Prices in USD per million tokens. Take them from the provider's current price list. */
export interface AiPricing {
  inputPerMillion: number;
  outputPerMillion: number;
}

export function estimateCostUsd(
  usage: Pick<TokenUsage, "inputTokens" | "outputTokens">,
  pricing: AiPricing,
): number {
  return (usage.inputTokens * pricing.inputPerMillion + usage.outputTokens * pricing.outputPerMillion) / 1_000_000;
}
