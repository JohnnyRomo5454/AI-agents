import { AppError } from "@ai-agents/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sleep, withTimeout } from "../src/index.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("withTimeout", () => {
  it("returns the result and leaves no timer behind", async () => {
    await expect(withTimeout(async () => "ok", { ms: 1000 })).resolves.toBe("ok");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("aborts the work, and stops waiting even if the work ignores it", async () => {
    let received: AbortSignal | undefined;
    const result = withTimeout(
      (signal) => {
        received = signal;
        return new Promise(() => {});
      },
      { ms: 1000, what: "Calendar" },
    );
    const check = expect(result).rejects.toMatchObject({ code: "timeout", message: "Calendar did not answer in 1000 ms" });
    await vi.advanceTimersByTimeAsync(1000);
    await check;
    expect(received?.aborted).toBe(true);
  });

  it("reports the timeout, not the error of the work it stopped", async () => {
    const result = withTimeout(
      (signal) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(new Error("socket closed")));
        }),
      { ms: 10 },
    );
    const check = expect(result).rejects.toMatchObject({ code: "timeout", retryable: true });
    await vi.advanceTimersByTimeAsync(10);
    await check;
  });

  it("passes on a cancellation from outside", async () => {
    const outer = new AbortController();
    const result = withTimeout(() => new Promise(() => {}), { ms: 1000, signal: outer.signal });
    outer.abort();
    await expect(result).rejects.toMatchObject({ code: "timeout", retryable: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start when it is already cancelled", async () => {
    const work = vi.fn(async () => 1);
    await expect(withTimeout(work, { ms: 10, signal: AbortSignal.abort() })).rejects.toBeInstanceOf(AppError);
    expect(work).not.toHaveBeenCalled();
  });
});

describe("sleep", () => {
  it("waits, and wakes up when it is cancelled", async () => {
    const done = sleep(50);
    await vi.advanceTimersByTimeAsync(50);
    await expect(done).resolves.toBeUndefined();

    const controller = new AbortController();
    const cancelled = sleep(50_000, controller.signal);
    controller.abort();
    await expect(cancelled).rejects.toBeInstanceOf(AppError);
    expect(vi.getTimerCount()).toBe(0);
  });
});
