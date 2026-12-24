import { AppError, type ErrorCode } from "@ai-agents/contracts";

/** A non-2xx HTTP answer. Stays inside an adapter: `toAppError` turns it into what the other packages see. */
export class HttpError extends Error {
  readonly status: number;
  /** Wait requested by the server through the Retry-After header. */
  readonly retryAfterMs: number | undefined;

  constructor(status: number, message = `HTTP ${status}`, options: { retryAfterMs?: number | undefined; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = "HttpError";
    this.status = status;
    this.retryAfterMs = options.retryAfterMs;
  }
}

/** Reads a Retry-After header, which is either seconds or an HTTP date. */
export function parseRetryAfter(header: string | null | undefined, now: Date): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now.getTime());
}

const NETWORK_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);

const STATUS_CODES: Readonly<Record<number, ErrorCode>> = {
  400: "invalid_input",
  401: "unauthorized",
  402: "forbidden",
  403: "forbidden",
  404: "not_found",
  408: "timeout",
  409: "conflict",
  410: "not_found",
  413: "invalid_input",
  422: "invalid_input",
  429: "rate_limited",
  501: "not_supported",
  504: "timeout",
};

function codeForStatus(status: number): ErrorCode {
  return STATUS_CODES[status] ?? (status >= 500 && status <= 599 ? "unavailable" : "internal");
}

/** Follows `cause`, because `fetch` hides the real network error inside it. */
function codeFor(error: unknown, depth = 0): ErrorCode {
  if (typeof error !== "object" || error === null || depth > 5) return "internal";
  const { status, statusCode, code, name, message, cause } = error as Record<string, unknown>;

  const httpStatus = status ?? statusCode;
  if (typeof httpStatus === "number") return codeForStatus(httpStatus);
  if (name === "TimeoutError") return "timeout";
  if (typeof code === "string" && NETWORK_CODES.has(code)) return "unavailable";
  if (cause !== undefined) return codeFor(cause, depth + 1);
  return name === "TypeError" && message === "fetch failed" ? "unavailable" : "internal";
}

/** The only thing a package may let out. An `AppError` passes untouched; the original stays in `cause`. */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof Error && error.name === "AbortError") return cancelled(error);
  const message = error instanceof Error ? error.message : String(error);
  return new AppError(codeFor(error), message, { cause: error });
}

export const isRetryable = (error: unknown): boolean => toAppError(error).retryable;

function cancelled(cause: unknown): AppError {
  return new AppError("timeout", "Cancelled by the caller", { retryable: false, cause });
}

/**
 * Why a signal stopped the work. A deadline can be tried again; a cancellation cannot.
 * To tell them apart from outside, look at the signal, not at the error.
 */
export function abortError(signal: AbortSignal): AppError {
  const reason: unknown = signal.reason;
  if (reason instanceof AppError) return reason;
  if (reason instanceof Error && reason.name === "TimeoutError") {
    return new AppError("timeout", "The deadline passed", { cause: reason });
  }
  return cancelled(reason);
}
