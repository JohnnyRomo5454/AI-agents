import type { ModelEvent } from "@ai-agents/contracts";
import { HttpError } from "@ai-agents/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardStream } from "../src/index.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const done: ModelEvent = { type: "done", reason: "end", usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 }, model: "m" };
const hello: ModelEvent = { type: "text", delta: "Hello" };
const never = new AbortController().signal;

async function* sends(...events: ModelEvent[]): AsyncGenerator<ModelEvent> {
  yield* events;
}

async function collect(events: AsyncIterable<ModelEvent>): Promise<ModelEvent[]> {
  const all: ModelEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
}

describe("guardStream", () => {
  it("passes a good answer through, and ignores what comes after `done`", async () => {
    expect(await collect(guardStream(() => sends(hello, done, hello, done), { signal: never }))).toEqual([hello, done]);
  });

  it("turns silence into a timeout, and restarts the count with every event", async () => {
    const slow = async function* (): AsyncGenerator<ModelEvent> {
      for (const event of [hello, hello]) {
        await new Promise((resolve) => setTimeout(resolve, 900));
        yield event;
      }
      await new Promise(() => {});
    };
    const received: ModelEvent[] = [];
    const reading = (async () => {
      for await (const event of guardStream(slow, { signal: never, idleTimeoutMs: 1000 })) received.push(event);
    })();
    const check = expect(reading).rejects.toMatchObject({ code: "timeout", retryable: true });
    await vi.advanceTimersByTimeAsync(3000);
    await check;
    expect(received).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("translates the errors of the provider, also the ones thrown before the first event", async () => {
    const open = (): AsyncIterable<ModelEvent> => {
      throw new HttpError(429);
    };
    await expect(collect(guardStream(open, { signal: never }))).rejects.toMatchObject({ name: "AppError", code: "rate_limited" });
  });

  it("closes the connection when it ends, fails or is left halfway", async () => {
    const signals: AbortSignal[] = [];
    const open = (events: ModelEvent[]) => (signal: AbortSignal) => {
      signals.push(signal);
      return sends(...events);
    };
    await collect(guardStream(open([done]), { signal: never }));
    await collect(guardStream(open([hello]), { signal: never })).catch(() => undefined);
    for await (const _ of guardStream(open([hello, done]), { signal: never })) break;
    expect(signals.map(({ aborted }) => aborted)).toEqual([true, true, true]);
  });

  it("keeps a good answer when the provider fails to close", async () => {
    const source = (): AsyncIterable<ModelEvent> => ({
      [Symbol.asyncIterator]: () => ({
        next: async () => ({ done: false, value: done }),
        return: () => {
          throw new Error("already closed");
        },
      }),
    });
    expect(await collect(guardStream(source, { signal: never }))).toEqual([done]);
  });

  it("gives nothing more once it is cancelled, even if events are ready", async () => {
    const controller = new AbortController();
    const received: ModelEvent[] = [];
    const reading = (async () => {
      for await (const event of guardStream(() => sends(hello, hello, done), { signal: controller.signal })) {
        received.push(event);
        controller.abort();
      }
    })();
    await expect(reading).rejects.toMatchObject({ code: "timeout", retryable: false });
    expect(received).toEqual([hello]);
  });
});
