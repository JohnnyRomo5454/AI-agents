import { AppError, type RawRequest } from "@ai-agents/contracts";
import { parseRetryAfter } from "@ai-agents/core";

export const headerOf = ({ headers }: RawRequest, name: string): string | undefined =>
  Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];

/** null when it is not JSON: a signed request with a body that nobody understands carries no message. */
export function bodyOf({ body }: RawRequest): unknown {
  try {
    return JSON.parse(Buffer.from(body).toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

export interface Answer {
  status: number;
  body: unknown;
  retryAfterMs?: number;
}

export interface Send {
  url: string;
  /** Sent as JSON, or as a form when it is a `URLSearchParams`. */
  body: unknown;
  headers?: Record<string, string>;
  fetch: typeof fetch;
  timeoutMs: number;
  now: Date;
}

/** The request never left: trying again cannot send it twice. */
const NEVER_LEFT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);

/**
 * Posts to a provider, which answers with JSON. It throws `unavailable` only when the message surely did not arrive, and `timeout`
 * when nobody knows. The address is never part of an error: some providers put the key in it.
 */
export async function postTo({ url, body, headers = {}, fetch: send, timeoutMs, now }: Send): Promise<Answer> {
  let response: Response;
  try {
    response = await send(url, {
      method: "POST",
      headers: { "content-type": body instanceof URLSearchParams ? "application/x-www-form-urlencoded" : "application/json", ...headers },
      body: body instanceof URLSearchParams ? body.toString() : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const code = (error as { cause?: { code?: string } }).cause?.code;
    if (code !== undefined && NEVER_LEFT.has(code)) throw new AppError("unavailable", `The provider could not be reached (${code})`);
    throw new AppError("timeout", "The provider did not answer: nobody knows whether the message arrived", { retryable: false });
  }
  const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"), now);
  const answer: unknown = await response.json().catch(() => null);
  return { status: response.status, body: answer, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) };
}

/** Asks a provider for something. Nothing changes there, so every failure can be tried again. */
export async function getFrom({ url, headers, fetch: send, timeoutMs, signal }: Pick<Send, "url" | "headers" | "fetch" | "timeoutMs"> & { signal: AbortSignal }): Promise<Response> {
  try {
    return await send(url, { method: "GET", ...(headers === undefined ? {} : { headers }), signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) });
  } catch {
    throw new AppError("unavailable", "The provider did not give the file");
  }
}

/** The body, unless it is larger than allowed: what the provider says about its size is not believed. */
export async function bytesOf(response: Response, maxBytes: number): Promise<Uint8Array> {
  const pieces: Uint8Array[] = [];
  let size = 0;
  const body = response.body as AsyncIterable<Uint8Array> | null;
  for await (const piece of body ?? []) {
    size += piece.byteLength;
    if (size > maxBytes) throw new AppError("invalid_input", "The file is too large");
    pieces.push(piece);
  }
  return Buffer.concat(pieces);
}

/** What a provider said no to. Only its numbers go out, never its text: it can repeat what was sent. */
export function refusal(status: number, detail: string): AppError {
  const message = `The provider refused the message (HTTP ${status}${detail})`;
  if (status === 429) return new AppError("rate_limited", message);
  if (status >= 500) return new AppError("unavailable", message);
  if (status === 401) return new AppError("unauthorized", message);
  if (status === 403) return new AppError("forbidden", message);
  return new AppError("invalid_input", message);
}
