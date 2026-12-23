import { AppError } from "@ai-agents/contracts";
import { describe, expect, it, vi } from "vitest";
import { HttpError, retry, type RetryOptions } from "../src/index.ts";

function setup(options: RetryOptions = {}) {
  const waits: number[] = [];
  const settings: RetryOptions = {
    random: () => 1,
    sleep: async (ms) => void waits.push(ms),
    ...options,
  };
  return { waits, settings };
}

const failing = (error: Error) => vi.fn(() => Promise.reject(error));

describe("retry", () => {
  it("returns the first success and waits longer each time", async () => {
    const { waits, settings } = setup({ baseDelayMs: 100 });
    const fn = vi
      .fn<(attempt: number) => Promise<string>>()
      .mockRejectedValueOnce(new HttpError(503))
      .mockRejectedValueOnce(new AppError("rate_limited", "slow down"))
      .mockResolvedValue("ok");
    await expect(retry(fn, settings)).resolves.toBe("ok");
    expect(fn.mock.calls).toEqual([[1], [2], [3]]);
    expect(waits).toEqual([100, 200]);
  });

  it("throws the last error as AppError when attempts run out, without a final wait", async () => {
    const { waits, settings } = setup({ attempts: 3 });
    const last = new HttpError(500);
    const fn = failing(last);
    const error = await retry(fn, settings).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: "unavailable", message: "HTTP 500", cause: last });
    expect(fn).toHaveBeenCalledTimes(3);
    expect(waits).toHaveLength(2);
  });

  it.each([new HttpError(401), new AppError("conflict", "taken"), new TypeError("x is not a function")])(
    "does not repeat what will not fix itself: %s",
    async (error) => {
      const { settings } = setup();
      const fn = failing(error);
      await expect(retry(fn, settings)).rejects.toBeInstanceOf(AppError);
      expect(fn).toHaveBeenCalledTimes(1);
    },
  );

  it("applies jitter between 50% and 100%, and caps the delay", async () => {
    const low = setup({ attempts: 2, baseDelayMs: 100, random: () => 0 });
    await expect(retry(failing(new HttpError(500)), low.settings)).rejects.toThrow();
    expect(low.waits).toEqual([50]);

    const capped = setup({ attempts: 5, baseDelayMs: 100, maxDelayMs: 250 });
    await expect(retry(failing(new HttpError(500)), capped.settings)).rejects.toThrow();
    expect(capped.waits).toEqual([100, 200, 250, 250]);
  });

  it("obeys Retry-After, also inside an AppError, and gives up if it is too long", async () => {
    const slow = new HttpError(429, "slow", { retryAfterMs: 7000 });
    const wrapped = new AppError("rate_limited", "slow", { cause: slow });
    const short = setup({ attempts: 2, maxDelayMs: 10 });
    await expect(retry(failing(wrapped), short.settings)).rejects.toThrow();
    expect(short.waits).toEqual([7000]);

    const long = setup({ maxRetryAfterMs: 1000 });
    const fn = failing(slow);
    await expect(retry(fn, long.settings)).rejects.toThrow("slow");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("reports each retry", async () => {
    const onRetry = vi.fn();
    const error = new AppError("unavailable", "down");
    const { settings } = setup({ attempts: 2, baseDelayMs: 100, onRetry });
    await expect(retry(failing(error), settings)).rejects.toThrow();
    expect(onRetry.mock.calls).toEqual([[{ error, attempt: 1, delayMs: 100 }]]);
  });

  it("stops waiting when the caller cancels", async () => {
    const controller = new AbortController();
    const fn = failing(new HttpError(503));
    const result = retry(fn, { baseDelayMs: 60_000, signal: controller.signal, onRetry: () => controller.abort() });
    await expect(result).rejects.toMatchObject({ code: "timeout", retryable: false });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid number of attempts", async () => {
    await expect(retry(async () => 1, { attempts: 0 })).rejects.toMatchObject({ code: "invalid_input" });
  });
});
