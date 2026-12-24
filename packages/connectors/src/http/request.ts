import { AppError } from "@ai-agents/contracts";
import { HttpError, parseRetryAfter, toAppError } from "@ai-agents/core";

/** The part of `fetch` that the connectors use, so a test or a guard can stand in for it. */
export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<Response>;

export interface CallOptions {
  fetch?: Fetch;
  /** After this long without the whole answer, the call fails. It may still have been done on the other side. */
  timeoutMs?: number;
}

export interface Call {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

export const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_ANSWER_BYTES = 2 * 1024 * 1024;

async function textOf(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_ANSWER_BYTES) throw new AppError("unavailable", "The answer of the other system is too long");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const parsed = (text: string): unknown => {
  try {
    return text === "" ? undefined : (JSON.parse(text) as unknown);
  } catch {
    return undefined;
  }
};

/**
 * One request to another system, with a deadline. Gives the JSON of a 2xx answer; anything else is an `AppError`
 * that says only the status, never what was sent or what came back: both may carry data of a customer.
 */
export async function call({ method = "GET", url, headers = {}, body }: Call, { fetch: send = fetch, timeoutMs = DEFAULT_TIMEOUT_MS }: CallOptions = {}): Promise<unknown> {
  let response: Response;
  let text: string;
  try {
    response = await send(url, { method, headers, ...(body === undefined ? {} : { body }), signal: AbortSignal.timeout(timeoutMs) });
    text = await textOf(response);
  } catch (error) {
    throw toAppError(error);
  }
  if (response.ok) return parsed(text);
  const wait = response.headers.get("retry-after");
  const sentAt = response.headers.get("date");
  // A wait given as a date is only usable against the clock of who sent it.
  const retryAfterMs = sentAt === null && !/^\d+$/.test(wait ?? "") ? undefined : parseRetryAfter(wait, new Date(sentAt ?? 0));
  const cause = new HttpError(response.status, `The other system answered ${response.status}`, { retryAfterMs });
  throw toAppError(cause);
}
