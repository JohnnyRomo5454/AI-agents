import { describe, expect, it, onTestFinished } from "vitest";
import { Chat, type Browser } from "../src/chat.ts";
import { readEvents, type ServerEvent } from "../src/events.ts";

const encoder = new TextEncoder();
const memory = () => {
  const values = new Map<string, string>();
  return { values, getItem: (name: string) => values.get(name) ?? null, setItem: (name: string, value: string) => void values.set(name, value) };
};

interface Said {
  id: string;
  text: string;
}

/** A server in memory. It keeps each id once, as the real one does. */
class FakeServer {
  up = true;
  /** What to answer, instead, to the next requests of a path. */
  readonly next = new Map<string, (() => Response)[]>();
  readonly requests: { path: string; headers: Record<string, string>; body: unknown }[] = [];
  readonly said: Said[] = [];
  /** The answer to a message is lost after being saved. */
  loseAnswers = 0;
  tokens = 0;
  readonly #streams = new Set<ReadableStreamDefaultController<Uint8Array>>();
  readonly #events: string[] = [];

  readonly fetch: Browser["fetch"] = async (url, init) => {
    const path = new URL(url).pathname.replace("/v1/widget/", "");
    const headers = init.headers as Record<string, string>;
    const body = init.body === undefined ? undefined : (JSON.parse(init.body as string) as Said);
    this.requests.push({ path, headers, body });
    if (!this.up) throw new TypeError("Failed to fetch");
    const instead = this.next.get(path)?.shift();
    if (instead !== undefined) return instead();
    if (path === "session") return Response.json({ token: `t${++this.tokens}`, greeting: "Hi! I am an AI assistant." });
    if (path === "conversation") {
      return Response.json({ status: this.said.length === 0 ? null : "ai", cursor: this.#events.length, messages: this.said.map((one, index) => this.#message(one, index)) });
    }
    if (path === "messages" && body !== undefined) {
      if (!this.said.some(({ id }) => id === body.id)) {
        this.said.push(body);
        this.event("message", this.#message(body, this.said.length - 1));
      }
      if (this.loseAnswers-- > 0) throw new TypeError("Connection reset");
      return Response.json({ accepted: true }, { status: 202 });
    }
    const from = Number(headers["last-event-id"]);
    return new Response(
      new ReadableStream<Uint8Array>({
        start: (controller) => {
          this.#streams.add(controller);
          for (const event of this.#events.slice(from)) controller.enqueue(encoder.encode(event));
          init.signal?.addEventListener("abort", () => {
            if (this.#streams.delete(controller)) controller.error(new DOMException("Aborted", "AbortError"));
          });
        },
      }),
    );
  };

  #message({ id, text }: Said, index: number) {
    return { id: `m${index}`, author: "customer", text, citations: [], options: [], clientId: id };
  }

  event(type: string, data: unknown): void {
    this.#events.push(`id: ${this.#events.length + 1}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    for (const stream of this.#streams) stream.enqueue(encoder.encode(this.#events.at(-1)));
  }

  fall(): void {
    this.up = false;
    for (const stream of this.#streams) stream.error(new TypeError("network error"));
    this.#streams.clear();
  }

  count(path: string): number {
    return this.requests.filter((one) => one.path === path).length;
  }
}

function open(server = new FakeServer(), shared = memory(), own = memory()) {
  let ids = 0;
  let last: Promise<unknown> = Promise.resolve();
  const waits: number[] = [];
  const browser: Browser = {
    fetch: server.fetch,
    shared,
    own,
    // Time passes at once, and lets everything else happen before.
    wait: (ms) => {
      waits.push(ms);
      return new Promise((resolve) => setTimeout(resolve, 2));
    },
    newId: () => `id${++ids}`,
    random: () => 0.5,
    lock: async (_, run) => {
      const turn = last.then(run, run);
      last = turn;
      return turn;
    },
  };
  const create = (): Chat => {
    const chat = new Chat({ server: "https://chat.test", key: "k", language: "en", browser });
    onTestFinished(() => chat.stop());
    return chat;
  };
  const chat = create();
  return { server, shared, own, waits, chat, create };
}
const online = (chat: Chat) => expect.poll(() => chat.state.connection).toBe("online");

describe("opening", () => {
  it("asks for a visit, loads what was said and listens from there", async () => {
    const { chat, server, shared } = open();
    chat.start();
    chat.start();
    await online(chat);
    await expect.poll(() => server.requests.map(({ path }) => path)).toEqual(["session", "conversation", "events"]);
    expect(chat.state.greeting).toContain("AI assistant");
    expect([...shared.values.values()]).toEqual(["t1"]);
    // The token never goes in an address.
    expect(server.requests.at(-1)?.headers).toEqual({ authorization: "Bearer t1", "last-event-id": "0" });
  });

  it("goes on with the visit of before", async () => {
    const { chat, server, shared } = open();
    shared.setItem("ai-agents:k:token", "old");
    chat.start();
    await online(chat);
    expect(server.requests[0]?.body).toEqual({ key: "k", language: "en", token: "old" });
  });

  it("two tabs that open at the same time are one visitor", async () => {
    const { chat, create, server } = open();
    const other = create();
    chat.start();
    other.start();
    await online(chat);
    await online(other);
    const bodies = server.requests.filter(({ path }) => path === "session").map(({ body }) => (body as { token?: string }).token);
    expect(bodies).toEqual([undefined, "t1"]);
  });

  it("with the server down it says so, keeps trying each time later, and works when it comes back", async () => {
    const { chat, server, waits } = open();
    server.up = false;
    chat.start();
    await expect.poll(() => chat.state.connection).toBe("offline");
    await expect.poll(() => waits.length).toBeGreaterThan(6);
    expect(waits.slice(0, 6)).toEqual([1000, 2000, 5000, 10_000, 20_000, 30_000]);
    server.up = true;
    await online(chat);
  });

  it("does not insist when the site cannot use the chat", async () => {
    const { chat, server } = open();
    server.next.set("session", [() => Response.json({ error: { code: "forbidden", message: "No" } }, { status: 403 })]);
    chat.start();
    await expect.poll(() => chat.state.connection).toBe("refused");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(server.requests).toHaveLength(1);
  });

  it("works when the browser does not let it store anything", async () => {
    const forbidden = { values: new Map<string, string>(), getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("QuotaExceededError"); } };
    const { chat, server } = open(new FakeServer(), forbidden, forbidden);
    chat.start();
    await online(chat);
    chat.send("Hi");
    await expect.poll(() => server.said).toHaveLength(1);
  });
});

describe("sending", () => {
  it("is one message although the answer of the server is lost and it is sent again", async () => {
    const { chat, server } = open();
    chat.start();
    await online(chat);
    server.loseAnswers = 2;
    chat.send("Hello");
    await expect.poll(() => server.count("messages")).toBe(3);
    await expect.poll(() => chat.state.pending).toEqual([]);
    expect(server.said).toEqual([{ id: "id1", text: "Hello" }]);
    expect(chat.state.messages).toHaveLength(1);
  });

  it("keeps the order in which they were written, also when the first one is slow", async () => {
    const { chat, server } = open();
    chat.start();
    await online(chat);
    server.next.set("messages", [() => new Response("", { status: 503 })]);
    chat.send("one");
    chat.send("two");
    await expect.poll(() => server.said.map(({ text }) => text)).toEqual(["one", "two"]);
  });

  it("sends when the connection is back what was written without it", async () => {
    const { chat, server } = open();
    chat.start();
    await online(chat);
    server.fall();
    chat.send("Are you there?");
    await expect.poll(() => chat.state.pending[0]?.state).toBe("failed");
    expect(chat.state.connection).toBe("offline");
    server.up = true;
    await expect.poll(() => chat.state.messages.map(({ text }) => text)).toEqual(["Are you there?"]);
    expect(chat.state.pending).toEqual([]);
    expect(server.said).toHaveLength(1);
  });

  it("does not lose what was being sent when the page is reloaded, and does not repeat what had arrived", async () => {
    const { chat, create, server, own } = open();
    chat.start();
    await online(chat);
    server.fall();
    chat.send("one");
    chat.stop();
    // The first one had arrived, and nobody told the page.
    server.said.push({ id: "id1", text: "one" });
    own.setItem("ai-agents:k:pending", JSON.stringify([{ id: "id1", text: "one" }, { id: "id9", text: "two" }]));

    server.up = true;
    const again = create();
    expect(again.state.pending.map(({ text }) => text)).toEqual(["one", "two"]);
    again.start();
    await expect.poll(() => again.state.messages.map(({ text }) => text)).toEqual(["one", "two"]);
    expect(server.said).toHaveLength(2);
  });

  it.each([
    [429, "too_many"],
    [400, "rejected"],
  ])("with a %i it does not insist by itself, and the visitor can", async (status, reason) => {
    const { chat, server } = open();
    chat.start();
    await online(chat);
    server.next.set("messages", [() => Response.json({ error: { code: "x", message: "x" } }, { status })]);
    chat.send("Hi");
    await expect.poll(() => chat.state.pending[0]).toEqual({ id: "id1", text: "Hi", state: "failed", reason });
    expect(server.count("messages")).toBe(1);
    chat.retry("id1");
    await expect.poll(() => server.said).toEqual([{ id: "id1", text: "Hi" }]);
  });

  it("asks for another token when it is old, and goes on with the same visit", async () => {
    const { chat, server } = open();
    chat.start();
    await online(chat);
    server.next.set("messages", [() => Response.json({ error: { code: "unauthorized", message: "x" } }, { status: 401 })]);
    chat.send("Hi");
    await expect.poll(() => server.said).toHaveLength(1);
    expect(server.requests.filter(({ path }) => path === "session").at(-1)?.body).toMatchObject({ token: "t1" });
    expect(server.requests.findLast(({ path }) => path === "messages")?.headers.authorization).toBe("Bearer t2");
  });
});

describe("listening", () => {
  it("an answer cut in the middle is whole after coming back", async () => {
    const { chat, server } = open();
    chat.start();
    await online(chat);
    await expect.poll(() => server.count("events")).toBe(1);
    server.event("delta", { runId: "r1", text: "It costs " });
    await expect.poll(() => chat.state.live?.text).toBe("It costs ");
    server.fall();
    await expect.poll(() => chat.state.connection).toBe("offline");
    // What was already read stays in sight.
    expect(chat.state.live?.text).toBe("It costs ");
    server.up = true;
    await online(chat);
    server.event("message", { id: "a1", author: "agent", text: "It costs $38", citations: [], options: [], runId: "r1" });
    await expect.poll(() => chat.state.messages.map(({ text }) => text)).toEqual(["It costs $38"]);
    expect(chat.state.live).toBeUndefined();
  });

  it("ignores what it does not know, and goes on", async () => {
    const { chat, server } = open();
    chat.start();
    await online(chat);
    await expect.poll(() => server.count("events")).toBe(1);
    server.event("something_new", { a: 1 });
    server.event("toString", {});
    server.event("message", { id: 7 });
    server.event("status", { status: "human" });
    await expect.poll(() => chat.state.status).toBe("human");
    expect(chat.state.messages).toEqual([]);
  });

  it("stops when it is told to, and starts again without losing anything", async () => {
    const { chat, server } = open();
    chat.start();
    await expect.poll(() => server.count("events")).toBe(1);
    chat.stop();
    server.said.push({ id: "of-another-tab", text: "Hello" });
    chat.start();
    await expect.poll(() => chat.state.messages.map(({ text }) => text)).toEqual(["Hello"]);
  });
});

describe("reading events", () => {
  const read = async (chunks: readonly (string | Uint8Array)[]): Promise<ServerEvent[]> => {
    const events: ServerEvent[] = [];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
        controller.close();
      },
    });
    await readEvents(body, (event) => events.push(event));
    return events;
  };

  it("does not depend on where the network cuts it", async () => {
    const whole = encoder.encode('id: 1\r\nevent: delta\r\ndata: {"text":"¿Cuánto? 🧽"}\r\n\r\n: ping\n\nid: 2\ndata: a\ndata: b\n\n');
    const expected = [
      { id: "1", type: "delta", data: '{"text":"¿Cuánto? 🧽"}' },
      { id: "2", type: "message", data: "a\nb" },
    ];
    expect(await read([whole])).toEqual(expected);
    expect(await read([...whole].map((byte) => new Uint8Array([byte])))).toEqual(expected);
  });

  it("does not give an event that was cut", async () => {
    expect(await read(["event: message\ndata: {\"half\":"])).toEqual([]);
    expect(await read(["event: message\ndata: {}\n"])).toEqual([]);
  });
});
