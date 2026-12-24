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

export interface Answer {
  ok: boolean;
  status: number;
  headers: Headers;
  /** The JSON of the answer, when it is JSON. */
  body: unknown;
}

/** One request to another system, with a deadline. Gives whatever it answers; only not answering is an error. */
export async function exchange({ method = "GET", url, headers = {}, body }: Call, { fetch: send = fetch, timeoutMs = DEFAULT_TIMEOUT_MS }: CallOptions = {}): Promise<Answer> {
  try {
    const response = await send(url, { method, headers, ...(body === undefined ? {} : { body }), signal: AbortSignal.timeout(timeoutMs) });
    return { ok: response.ok, status: response.status, headers: response.headers, body: parsed(await textOf(response)) };
  } catch (error) {
    throw toAppError(error);
  }
}

/** The `AppError` of an answer that is not a 2xx: it says only the status, never what was sent or what came back, which may carry data of a customer. */
export function refusalOf({ status, headers }: Answer): AppError {
  const wait = headers.get("retry-after");
  const sentAt = headers.get("date");
  // A wait given as a date is only usable against the clock of who sent it.
  const retryAfterMs = sentAt === null && !/^\d+$/.test(wait ?? "") ? undefined : parseRetryAfter(wait, new Date(sentAt ?? 0));
  return toAppError(new HttpError(status, `The other system answered ${status}`, { retryAfterMs }));
}

/** Like `exchange`, and gives the JSON of a 2xx answer; anything else is an `AppError`. */
export async function call(request: Call, options: CallOptions = {}): Promise<unknown> {
  const answer = await exchange(request, options);
  if (answer.ok) return answer.body;
  throw refusalOf(answer);
}
