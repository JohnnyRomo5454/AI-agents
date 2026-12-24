import { AppError, type ModelEvent } from "@ai-agents/contracts";
import { abortError, toAppError } from "@ai-agents/core";

export interface StreamGuardOptions {
  signal: AbortSignal;
  /** Longest silence allowed between two events. Default 60000. */
  idleTimeoutMs?: number;
}

/**
 * Makes any provider keep the promises of `ModelProvider.stream`, so each adapter only translates events:
 * - ends with exactly one `done`, or throws `AppError`
 * - a connection that closes halfway, or goes silent, is an error and not an endless wait
 * - stops when the signal aborts, even if the provider ignores it
 * - releases the connection when the reader leaves early
 */
export async function* guardStream(
  open: (signal: AbortSignal, alive: () => void) => AsyncIterable<ModelEvent>,
  options: StreamGuardOptions,
): AsyncGenerator<ModelEvent, void, undefined> {
  const { signal, idleTimeoutMs = 60_000 } = options;
  if (signal.aborted) throw abortError(signal);

  const connection = new AbortController();
  const aborted = Promise.withResolvers<never>();
  // Handled here too: the signal may abort while nobody is waiting for the next event.
  aborted.promise.catch(() => undefined);
  const onAbort = (): void => aborted.reject(abortError(signal));
  signal.addEventListener("abort", onAbort, { once: true });

  // A provider that is thinking sends things that are not events yet: they count against the silence too.
  let heardAt = 0;
  const alive = (): void => void (heardAt += 1);

  let events: AsyncIterator<ModelEvent> | undefined;
  try {
    events = open(connection.signal, alive)[Symbol.asyncIterator]();
    for (;;) {
      const next = await nextEvent(events, aborted.promise, idleTimeoutMs, () => heardAt);
      // The reader may have aborted while the event was on its way.
      if (signal.aborted) throw abortError(signal);
      if (next.done) throw new AppError("unavailable", "The model stopped before finishing its answer");
      yield next.value;
      if (next.value.type === "done") return;
    }
  } catch (error) {
    throw toAppError(error);
  } finally {
    signal.removeEventListener("abort", onAbort);
    connection.abort();
    // Not awaited: a provider that is stuck would hold us here. Closing badly does not spoil a good answer.
    void close(events);
  }
}

async function close(events: AsyncIterator<ModelEvent> | undefined): Promise<void> {
  try {
    await events?.return?.();
  } catch {
    // The answer, or the error that ended it, has already been given.
  }
}

async function nextEvent(
  events: AsyncIterator<ModelEvent>,
  aborted: Promise<never>,
  idleTimeoutMs: number,
  heardAt: () => number,
): Promise<IteratorResult<ModelEvent>> {
  const silence = Promise.withResolvers<never>();
  let seen = heardAt();
  const check = (): void => {
    if (heardAt() === seen) return silence.reject(new AppError("timeout", `The model sent nothing in ${idleTimeoutMs} ms`));
    seen = heardAt();
    timer = setTimeout(check, idleTimeoutMs);
  };
  let timer = setTimeout(check, idleTimeoutMs);
  try {
    return await Promise.race([aborted, silence.promise, events.next()]);
  } finally {
    clearTimeout(timer);
  }
}
