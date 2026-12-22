/** Shared primitives. No package may redefine these. */

/** One client business. Every stored row, job, trace and cost belongs to exactly one tenant. */
export type TenantId = string & { readonly __brand: "TenantId" };

/** Supported by the demos. Agents answer in the language of the person. */
export type Language = "en" | "es";

/** ISO 8601 in UTC. Time zones are applied only when showing or parsing a date. */
export type Timestamp = string;

/** Injected everywhere, so tests never depend on the real time. */
export interface Clock {
  now(): Date;
}

export interface Page<T> {
  items: T[];
  /** Absent on the last page. */
  nextCursor?: string;
}

export interface PageRequest {
  cursor?: string;
  /** Default 50, maximum 200. */
  limit?: number;
}

export type ErrorCode =
  | "invalid_input"
  | "not_found"
  | "unauthorized"
  | "forbidden"
  | "conflict"
  | "rate_limited"
  | "budget_exceeded"
  | "timeout"
  | "unavailable"
  | "not_supported"
  | "internal";

/** The only error type that crosses a package boundary. `message` is safe to log, never to show to a customer. */
export class AppError extends Error {
  readonly code: ErrorCode;
  /** True when trying again later may work. */
  readonly retryable: boolean;

  constructor(code: ErrorCode, message: string, options: { retryable?: boolean; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.retryable = options.retryable ?? (code === "rate_limited" || code === "timeout" || code === "unavailable");
  }
}
