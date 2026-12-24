import { AppError } from "@ai-agents/contracts";
import { HttpError, abortError, isRetryable, toAppError } from "./errors.ts";
import { systemRandom, type Random } from "./ids.ts";
import { sleep as realSleep } from "./time.ts";

export interface RetryOptions {
  /** Total tries, including the first one. Default 4. */
  attempts?: number;
  /** Default 500. */
  baseDelayMs?: number;
  /** Cap for the computed backoff. Default 30000. */
  maxDelayMs?: number;
  /** If the server asks to wait longer than this, give up instead of blocking. Default 120000. */
  maxRetryAfterMs?: number;
  /** Stops the waits and any new attempt. */
  signal?: AbortSignal | undefined;
  /** Default `isRetryable`. */
  shouldRetry?: (error: unknown) => boolean;
  onRetry?: (info: { error: AppError; attempt: number; delayMs: number }) => void;
  random?: Random;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** The wait that the server asked for, found through the chain of causes. */
export function requestedWait(error: unknown): number | undefined {
  for (let current = error, depth = 0; current instanceof Error && depth < 5; current = current.cause, depth++) {
    if (current instanceof HttpError) return current.retryAfterMs;
  }
  return undefined;
}

/**
 * Runs `fn` until it succeeds, with exponential backoff. Always throws `AppError`.
 * Each wait is between 50% and 100% of the step, so parallel clients do not retry in lockstep.
 * A Retry-After from the server wins over the computed wait.
 *
 * Only for work that is safe to repeat: reads, or writes that carry an idempotency key.
 */
export async function retry<T>(fn: (attempt: number) => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const {
    attempts = 4,
    baseDelayMs = 500,
    maxDelayMs = 30_000,
    maxRetryAfterMs = 120_000,
    signal,
    shouldRetry = isRetryable,
    onRetry,
    random = systemRandom,
    sleep = realSleep,
  } = options;
  if (!Number.isInteger(attempts) || attempts < 1) {
    throw new AppError("invalid_input", "retry: attempts must be an integer >= 1");
  }

  for (let attempt = 1; ; attempt++) {
    if (signal?.aborted) throw abortError(signal);
    try {
      return await fn(attempt);
    } catch (cause) {
      const error = toAppError(cause);
      if (attempt >= attempts || !shouldRetry(cause)) throw error;

      const retryAfterMs = requestedWait(cause);
      if (retryAfterMs !== undefined && retryAfterMs > maxRetryAfterMs) throw error;

      const step = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const delayMs = retryAfterMs ?? Math.round(step * (0.5 + random() * 0.5));
      onRetry?.({ error, attempt, delayMs });
      await sleep(delayMs, signal);
    }
  }
}
