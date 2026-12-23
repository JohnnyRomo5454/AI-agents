import { AppError } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { HttpError, abortError, parseRetryAfter, toAppError } from "../src/index.ts";

const withCode = (code: string) => Object.assign(new Error(code), { code });

describe("toAppError", () => {
  it.each([
    ["429", new HttpError(429), "rate_limited", true],
    ["500", new HttpError(500), "unavailable", true],
    ["599 of an SDK", { statusCode: 599 }, "unavailable", true],
    ["504", new HttpError(504), "timeout", true],
    ["400", new HttpError(400), "invalid_input", false],
    ["401", new HttpError(401), "unauthorized", false],
    ["404", { status: 404 }, "not_found", false],
    ["418", new HttpError(418), "internal", false],
    ["connection reset", withCode("ECONNRESET"), "unavailable", true],
    ["fetch with a network cause", new TypeError("fetch failed", { cause: withCode("ENOTFOUND") }), "unavailable", true],
    ["fetch without a cause", new TypeError("fetch failed"), "unavailable", true],
    ["fetch with a bad certificate", new TypeError("fetch failed", { cause: withCode("CERT_HAS_EXPIRED") }), "internal", false],
    ["deadline", new DOMException("late", "TimeoutError"), "timeout", true],
    ["cancelled by us", new DOMException("stop", "AbortError"), "timeout", false],
    ["a bug in the code", new TypeError("x is not a function"), "internal", false],
    ["not an object", "ECONNRESET", "internal", false],
    ["null", null, "internal", false],
  ])("%s", (_, error, code, retryable) => {
    const result = toAppError(error);
    expect(result).toBeInstanceOf(AppError);
    expect(result).toMatchObject({ code, retryable });
  });

  it("does not wrap an AppError again", () => {
    const error = new AppError("conflict", "taken");
    expect(toAppError(error)).toBe(error);
  });

  it("does not follow an endless chain of causes", () => {
    const error = new Error("loop");
    error.cause = error;
    expect(toAppError(error).code).toBe("internal");
  });
});

describe("abortError", () => {
  it("tells a deadline from a cancellation, and respects a reason that is already ours", () => {
    const mine = new AppError("budget_exceeded", "No money left");
    expect(abortError(AbortSignal.abort(mine))).toBe(mine);
    expect(abortError(AbortSignal.abort(new DOMException("late", "TimeoutError")))).toMatchObject({ code: "timeout", retryable: true });
    expect(abortError(AbortSignal.abort())).toMatchObject({ code: "timeout", retryable: false });
  });
});

describe("parseRetryAfter", () => {
  const now = new Date("2026-01-05T10:00:00Z");
  it.each([
    ["30", 30_000],
    ["Mon, 05 Jan 2026 10:01:00 GMT", 60_000],
    ["Mon, 05 Jan 2026 09:00:00 GMT", 0],
    ["soon", undefined],
    ["", undefined],
    [null, undefined],
  ])("%s", (header, expected) => {
    expect(parseRetryAfter(header, now)).toBe(expected);
  });
});
