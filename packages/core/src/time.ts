import { AppError } from "@ai-agents/contracts";
import { abortError } from "./errors.ts";

/** Waits, or throws as soon as the signal aborts. */
export async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw abortError(signal);
  await new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      if (signal) reject(abortError(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface TimeoutOptions {
  ms: number;
  /** Cancels from outside, before the time is up. */
  signal?: AbortSignal | undefined;
  /** Named in the error: "calendar". */
  what?: string;
}

/**
 * Gives `work` a signal that aborts when the time is up or the caller cancels, and stops waiting right then:
 * work that ignores its signal cannot hold the caller.
 */
export async function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>, options: TimeoutOptions): Promise<T> {
  const { ms, signal: outer, what = "The operation" } = options;
  if (outer?.aborted) throw abortError(outer);

  const controller = new AbortController();
  const stopped = Promise.withResolvers<never>();
  const stop = (error: AppError): void => {
    // Rejected before aborting: this error wins over whatever the work throws when it is aborted.
    stopped.reject(error);
    controller.abort(error);
  };
  const onAbort = (): void => {
    if (outer) stop(abortError(outer));
  };
  const timer = setTimeout(() => stop(new AppError("timeout", `${what} did not answer in ${ms} ms`)), ms);
  outer?.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([stopped.promise, work(controller.signal)]);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onAbort);
  }
}
