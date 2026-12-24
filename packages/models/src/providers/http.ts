import { AppError } from "@ai-agents/contracts";
import { providerError, retryAfterOf } from "./shared.ts";

export interface PostOptions {
  provider: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  signal: AbortSignal;
  fetch: typeof fetch;
  now: () => Date;
  /** Finds the short error code in the body of a refusal. */
  errorCode: (body: unknown) => unknown;
}

/** Posts JSON and gives the answer only when the provider accepted the request. */
export async function post({ provider, url, headers, body, signal, fetch: send, now, errorCode }: PostOptions): Promise<Response> {
  let response: Response;
  try {
    response = await send(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  } catch (error) {
    throw new AppError("unavailable", `${provider} could not be reached`, { cause: error });
  }
  if (response.ok) return response;
  const code = errorCode(await response.json().catch(() => null));
  throw providerError(provider, response.status, typeof code === "string" ? code : "", retryAfterOf(response.headers, now()));
}
