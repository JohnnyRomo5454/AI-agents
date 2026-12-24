import { AppError, type Clock, type ErrorCode, type ModelEvent, type ModelProvider, type ModelRequest } from "@ai-agents/contracts";
import { requestedWait, systemClock, toAppError, type Logger } from "@ai-agents/core";

export interface FallbackOptions {
  /** Failures in a row before a provider is left alone for a while. Default 2. */
  failuresToOpen?: number;
  /** How long it is left alone. A longer wait asked by the provider wins. Default 30 seconds. */
  cooldownMs?: number;
  clock?: Clock;
  logger?: Logger;
}

/** The failures that say something about the provider. A bad request says something about the request. */
const PROVIDER_FAILED = new Set<ErrorCode>(["unavailable", "timeout", "rate_limited", "unauthorized", "forbidden", "not_found"]);
/** These do not go away by asking again: one is enough. */
const BROKEN = new Set<ErrorCode>(["unauthorized", "forbidden", "not_found"]);

interface State {
  failures: number;
  openUntil: number;
}

/**
 * Asks the providers in order. It moves to the next one only while nothing has been said: after that,
 * a second answer would repeat or contradict what the customer already read.
 */
export class FallbackModel implements ModelProvider {
  readonly name = "fallback";
  readonly #providers: readonly ModelProvider[];
  readonly #states = new Map<ModelProvider, State>();
  readonly #options: Required<Omit<FallbackOptions, "logger">> & Pick<FallbackOptions, "logger">;

  constructor(providers: readonly ModelProvider[], options: FallbackOptions = {}) {
    if (providers.length === 0) throw new AppError("invalid_input", "FallbackModel needs at least one provider");
    this.#providers = providers;
    this.#options = { failuresToOpen: 2, cooldownMs: 30_000, clock: systemClock, ...options };
  }

  async *stream(request: ModelRequest, signal: AbortSignal): AsyncGenerator<ModelEvent, void, undefined> {
    const now = this.#options.clock.now().getTime();
    const closed = this.#providers.filter((provider) => (this.#states.get(provider)?.openUntil ?? 0) <= now);
    // With every provider left alone, trying them is still better than failing without trying.
    const order = closed.length > 0 ? closed : this.#providers;

    let failure: AppError | undefined;
    for (const provider of order) {
      let said = false;
      try {
        for await (const event of provider.stream(request, signal)) {
          said = true;
          if (event.type === "done") this.#states.delete(provider);
          yield event;
        }
        return;
      } catch (cause) {
        const error = toAppError(cause);
        if (signal.aborted) throw error;
        this.#note(provider, error, cause);
        if (said) throw error;
        // What is worth trying again later is what the caller should hear.
        if (failure === undefined || error.retryable || !failure.retryable) failure = error;
        this.#options.logger?.warn("A model provider failed", { provider: provider.name, code: error.code });
      }
    }
    throw failure ?? new AppError("unavailable", "No model provider answered");
  }

  #note(provider: ModelProvider, error: AppError, cause: unknown): void {
    if (!PROVIDER_FAILED.has(error.code)) return;
    const { failuresToOpen, cooldownMs, clock } = this.#options;
    const state = this.#states.get(provider) ?? { failures: 0, openUntil: 0 };
    state.failures += 1;
    const asked = requestedWait(cause);
    if (asked !== undefined || BROKEN.has(error.code) || state.failures >= failuresToOpen) {
      state.openUntil = clock.now().getTime() + Math.max(cooldownMs, asked ?? 0);
    }
    this.#states.set(provider, state);
  }
}
