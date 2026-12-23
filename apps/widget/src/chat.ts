/** Talks to the server: opens the visit, loads what was said, listens, and sends without losing or repeating anything. */
import { conversationSchema, errorSchema, eventSchemas, sessionSchema } from "./protocol.ts";
import { readEvents, type ServerEvent } from "./events.ts";
import { initialState, reduce, type Action, type FailReason, type Pending, type State } from "./state.ts";

/** What the browser gives. The tests give their own. */
export interface Browser {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** Shared by the tabs of the visitor. */
  shared: Pick<Storage, "getItem" | "setItem">;
  /** Of this tab, and it survives a reload. */
  own: Pick<Storage, "getItem" | "setItem">;
  /** Ends after `ms`, or before when the signal is aborted. */
  wait: (ms: number, signal: AbortSignal) => Promise<void>;
  newId: () => string;
  /** Between 0 and 1. */
  random: () => number;
  /** One tab at a time. */
  lock: <T>(name: string, run: () => Promise<T>) => Promise<T>;
}

export interface ChatOptions {
  server: string;
  key: string;
  language: "en" | "es";
  browser: Browser;
}

/** The server answered, and said no. */
class Refused extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

/** The server says something every 15 seconds. After this long, the connection is dead even if the browser does not know. */
const SILENCE_MS = 40_000;
const REQUEST_MS = 15_000;
const RETRY_MS = [1000, 2000, 5000, 10_000, 20_000, 30_000];
/** The key is wrong or the site is not in its list: nothing that the visitor does can fix it. */
const isFinal = (error: unknown): boolean => error instanceof Refused && (error.status === 401 || error.status === 403);

export class Chat {
  state: State = initialState;
  readonly #options: ChatOptions;
  readonly #listeners = new Set<(state: State) => void>();
  readonly #names: { token: string; pending: string };
  #token: string | undefined;
  #running: AbortController | undefined;
  /** Aborted to try again now, without waiting for the turn. */
  #pause = new AbortController();
  /** One after the other: two messages in a row arrive in the order in which they were written. */
  #queue: Promise<void> = Promise.resolve();

  constructor(options: ChatOptions) {
    this.#options = options;
    this.#names = { token: `ai-agents:${options.key}:token`, pending: `ai-agents:${options.key}:pending` };
    for (const { id, text } of this.#stored()) this.#dispatch({ type: "failed", id, text, reason: "offline" });
  }

  subscribe(listener: (state: State) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  start(): void {
    if (this.#running !== undefined) return;
    const running = new AbortController();
    this.#running = running;
    void this.#run(running.signal);
  }

  stop(): void {
    this.#running?.abort();
    this.#running = undefined;
  }

  /** The network is back, or the visitor is looking again. */
  wake(): void {
    this.#pause.abort();
  }

  send(text: string): void {
    const id = this.#options.browser.newId();
    this.#enqueue(id, text);
  }

  /** The same id: if it had arrived, the server knows that it is the same message. */
  retry(id: string): void {
    const pending = this.state.pending.find((one) => one.id === id);
    if (pending?.state === "failed") this.#enqueue(id, pending.text);
  }

  #dispatch(action: Action): void {
    const { pending } = this.state;
    this.state = reduce(this.state, action);
    if (this.state.pending !== pending) this.#keep(this.state.pending);
    for (const listener of this.#listeners) listener(this.state);
  }

  // ---------------------------------------------------------------- receive

  async #run(signal: AbortSignal): Promise<void> {
    let failures = 0;
    while (!signal.aborted) {
      try {
        if (this.#token === undefined) await this.#openVisit();
        const cursor = await this.#load();
        if (signal.aborted) return;
        failures = 0;
        this.#dispatch({ type: "connection", connection: "online" });
        for (const { id, reason, state } of this.state.pending) if (state === "failed" && reason === "offline") this.retry(id);
        await this.#listen(cursor, signal);
      } catch (error) {
        if (signal.aborted) return;
        if (isFinal(error) && this.#token === undefined) {
          this.#dispatch({ type: "connection", connection: "refused" });
          return;
        }
        // The first cut can be only a server that starts again. The visitor is told when coming back also fails.
        if (failures > 0 || this.state.connection !== "online") this.#dispatch({ type: "connection", connection: "offline" });
      }
      const ms = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)] ?? 0;
      failures += 1;
      // Not all the visitors at the same time when the server comes back.
      this.#pause = new AbortController();
      await this.#options.browser.wait(ms * (0.75 + this.#options.browser.random() / 2), AbortSignal.any([signal, this.#pause.signal]));
    }
  }

  async #openVisit(): Promise<void> {
    const { key, language, browser } = this.#options;
    // Two tabs that open together would be two visitors.
    await browser.lock(this.#names.token, async () => {
      const before = read(browser.shared, this.#names.token);
      const session = sessionSchema.parse(await this.#request("/v1/widget/session", { key, language, ...(before === null ? {} : { token: before }) }));
      this.#token = session.token;
      write(browser.shared, this.#names.token, session.token);
      this.#dispatch({ type: "greeting", greeting: session.greeting });
    });
  }

  async #load(): Promise<number> {
    const { cursor, status, messages } = conversationSchema.parse(await this.#authorized("/v1/widget/conversation"));
    this.#dispatch({ type: "loaded", status, messages });
    return cursor;
  }

  async #listen(cursor: number, signal: AbortSignal): Promise<void> {
    const silence = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const heard = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => silence.abort(), SILENCE_MS);
    };
    heard();
    try {
      const response = await this.#options.browser.fetch(`${this.#options.server}/v1/widget/events`, {
        headers: { authorization: `Bearer ${this.#token ?? ""}`, "last-event-id": String(cursor) },
        signal: AbortSignal.any([signal, silence.signal]),
      });
      if (!response.ok || response.body === null) {
        if (response.status === 401) this.#token = undefined;
        throw await refusal(response);
      }
      await readEvents(response.body, (event) => this.#receive(event), heard);
    } finally {
      clearTimeout(timer);
    }
  }

  #receive({ type, data }: ServerEvent): void {
    if (!Object.hasOwn(eventSchemas, type)) return;
    const name = type as keyof typeof eventSchemas;
    const parsed = eventSchemas[name].safeParse(JSON.parse(data));
    // A newer server can say things that this widget does not know.
    if (!parsed.success) return;
    this.#dispatch((name === "message" ? { type: name, message: parsed.data } : { type: name, ...parsed.data }) as Action);
  }

  // ---------------------------------------------------------------- send

  #enqueue(id: string, text: string): void {
    this.#dispatch({ type: "sending", id, text });
    this.#queue = this.#queue.then(() => this.#deliver(id, text));
  }

  async #deliver(id: string, text: string): Promise<void> {
    const { browser } = this.#options;
    let reason: FailReason = "offline";
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await browser.wait(1000 * attempt, new AbortController().signal);
      try {
        await this.#authorized("/v1/widget/messages", { id, text });
        this.#dispatch({ type: "sent", id });
        return;
      } catch (error) {
        if (!(error instanceof Refused) || error.status >= 500) continue;
        reason = error.status === 429 ? "too_many" : "rejected";
        break;
      }
    }
    this.#dispatch({ type: "failed", id, text, reason });
  }

  /** With the token of the visitor. When it is old, a new one goes on with the same conversation. */
  async #authorized(path: string, body?: unknown): Promise<unknown> {
    if (this.#token === undefined) await this.#openVisit();
    try {
      return await this.#request(path, body);
    } catch (error) {
      if (!(error instanceof Refused) || error.status !== 401) throw error;
      this.#token = undefined;
      await this.#openVisit();
      return this.#request(path, body);
    }
  }

  async #request(path: string, body?: unknown): Promise<unknown> {
    const response = await this.#options.browser.fetch(`${this.#options.server}${path}`, {
      signal: AbortSignal.timeout(REQUEST_MS),
      headers: { ...(this.#token === undefined ? {} : { authorization: `Bearer ${this.#token}` }), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    });
    if (!response.ok) throw await refusal(response);
    return response.json();
  }

  // ---------------------------------------------------------------- what survives a reload

  #stored(): Pick<Pending, "id" | "text">[] {
    try {
      const list = JSON.parse(read(this.#options.browser.own, this.#names.pending) ?? "[]") as unknown;
      return Array.isArray(list) ? list.filter((one): one is Pending => typeof (one as Pending | null)?.id === "string" && typeof (one as Pending).text === "string") : [];
    } catch {
      return [];
    }
  }

  #keep(pending: readonly Pending[]): void {
    write(this.#options.browser.own, this.#names.pending, JSON.stringify(pending.map(({ id, text }) => ({ id, text }))));
  }
}

async function refusal(response: Response): Promise<Refused> {
  const parsed = errorSchema.safeParse(await response.json().catch(() => undefined));
  return new Refused(response.status, parsed.success ? parsed.data.error.code : "unknown");
}

/** A browser can forbid the storage, or have it full. Then the visit lasts until the page is closed. */
function read(storage: Browser["shared"], name: string): string | null {
  try {
    return storage.getItem(name);
  } catch {
    return null;
  }
}
function write(storage: Browser["shared"], name: string, value: string): void {
  try {
    storage.setItem(name, value);
  } catch {
    // See above.
  }
}
