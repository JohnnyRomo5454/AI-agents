/** A recorded answer of a provider, and where its shape comes from. */
export interface Fixture {
  /** A link to the official documentation or package, or a note with [VERIFICAR]. */
  source: string;
  status?: number;
  headers?: Record<string, string>;
  /** The body as it travels: server-sent events or JSON. */
  body: string;
  /** What happens after the body. Default: the connection closes. */
  then?: "close" | "hang" | "break";
}

export interface Sent {
  url: string;
  headers: Headers;
  body: unknown;
}

/** Server-sent events: each item is `[name, data]`, or only data for providers that do not name them. */
export const events = (...list: unknown[]): string =>
  list
    .map((item) => (Array.isArray(item) ? `event: ${String(item[0])}\ndata: ${JSON.stringify(item[1])}\n\n` : `data: ${JSON.stringify(item)}\n\n`))
    .join("");

/**
 * A `fetch` that answers with the fixtures, in order, and repeats the last one. The body arrives in pieces
 * of `chunk` bytes, so events and characters are cut anywhere, as on a real network.
 */
export function serve(fixtures: Fixture | readonly Fixture[], options: { chunk?: number; sent?: Sent[] } = {}): typeof fetch {
  const { chunk = 7, sent = [] } = options;
  const list = Array.isArray(fixtures) ? (fixtures as readonly Fixture[]) : [fixtures as Fixture];

  return async (input, init) => {
    const fixture = list[Math.min(sent.length, list.length - 1)];
    if (fixture === undefined) throw new Error("No fixture to serve");
    sent.push({
      url: input instanceof Request ? input.url : String(input),
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : init?.body,
    });
    const { status = 200, headers = {}, body, then = "close" } = fixture;
    const bytes = new TextEncoder().encode(body);
    let at = 0;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        init?.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true });
      },
      pull(controller) {
        if (at < bytes.length) return void controller.enqueue(bytes.slice(at, (at += chunk)));
        if (then === "close") return controller.close();
        if (then === "break") return controller.error(new TypeError("terminated"));
        return new Promise<void>(() => undefined);
      },
    });
    const type = status === 200 && body.startsWith("event:") ? "text/event-stream" : body.startsWith("data:") ? "text/event-stream" : "application/json";
    return new Response(stream, { status, headers: { "content-type": type, ...headers } });
  };
}
