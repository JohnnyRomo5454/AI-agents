/* Stand-ins for systems outside: they answer as their documentation says, and can also answer late or not let in. */
import type { Fetch } from "../http/request.ts";

export interface FakeRequest {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: string;
}

export interface FakeAnswer {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface FakeServer {
  fetch: Fetch;
  /** Every request that arrived, in order. */
  requests: FakeRequest[];
}

export function fakeServer(answer: (request: FakeRequest) => FakeAnswer | Promise<FakeAnswer>): FakeServer {
  const requests: FakeRequest[] = [];
  return {
    requests,
    fetch: async (url, { method, headers, body = "", signal }) => {
      signal.throwIfAborted();
      const request = { method, url: new URL(url), headers, body };
      requests.push(request);
      const { status = 200, body: sent, headers: answered = {} } = await answer(request);
      const text = sent === undefined ? null : typeof sent === "string" ? sent : JSON.stringify(sent);
      return new Response(status === 204 ? null : text, { status, headers: answered });
    },
  };
}

/** The system does what it is asked, and its answer arrives after our deadline. */
export function answeringLate(send: Fetch, isLate: (method: string, url: string) => boolean): Fetch {
  return async (url, init) => {
    const response = await send(url, init);
    if (!isLate(init.method, url)) return response;
    return new Promise((_resolve, reject) => {
      const give = (): void => reject(init.signal.reason as Error);
      if (init.signal.aborted) give();
      else init.signal.addEventListener("abort", give);
    });
  };
}
