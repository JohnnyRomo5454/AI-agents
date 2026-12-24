/* The review of queue 12: cases that it did not try. */
import { AppError, HoldForReview, type ProcessedDocument, type TenantId } from "@ai-agents/contracts";
import { createSealer, ManualClock } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { MemoryCoordinator } from "../src/coordinator.ts";
import { guardedFetch } from "../src/http/guarded.ts";
import type { Fetch } from "../src/http/request.ts";
import { Connections } from "../src/oauth/connections.ts";
import { MemoryConnectionStore } from "../src/oauth/memory-store.ts";
import { googleProvider } from "../src/oauth/providers.ts";
import { quickBooksSink } from "../src/sinks/quickbooks.ts";
import { fakeOAuth } from "../src/testing/fake-oauth.ts";
import { fakeQuickBooks } from "../src/testing/fake-quickbooks.ts";

const mine = "one" as TenantId;

/** Lets everything that does not wait for the held answer happen first. */
const goOn = async (): Promise<void> => {
  for (let turn = 0; turn < 50; turn++) await new Promise((resolve) => setImmediate(resolve));
};

/** A token endpoint whose answers to a renewal wait until the test lets them go. */
function held() {
  const clock = new ManualClock("2026-03-06T13:00:00.000Z");
  const server = fakeOAuth();
  const store = new MemoryConnectionStore();
  let next = 0;
  let release: () => void = () => undefined;
  let arrived: () => void = () => undefined;
  const isWaiting = new Promise<void>((resolve) => (arrived = resolve));
  const gate = new Promise<void>((resolve) => (release = resolve));
  const fetch: Fetch = async (url, init) => {
    const response = await server.fetch(url, init);
    if (new URLSearchParams(init.body).get("grant_type") === "refresh_token") {
      arrived();
      await gate;
    }
    return response;
  };
  const connections = new Connections({
    store,
    coordinator: new MemoryCoordinator(clock),
    providers: [googleProvider({ clientId: "client-id", clientSecret: "client-secret" })],
    sealer: createSealer("an-invented-secret-for-the-tests", "connection-tokens"),
    redirectUri: "https://panel.bright-home.test/panel/",
    clock,
    token: () => `random-${++next}`,
    sleep: async () => new Promise((resolve) => setImmediate(resolve)),
    fetch,
  });
  const connect = async (): Promise<void> => {
    const state = new URL((await connections.start(mine, "google")).url).searchParams.get("state") ?? "";
    await connections.finish(mine, { state, code: "code" });
  };
  const use = (): Promise<string> =>
    connections.session("google").use(mine, async (token) => {
      if (token !== server.access()) throw new AppError("unauthorized", "Not let in");
      return token;
    });
  return { clock, server, store, connections, connect, use, release: () => release(), isWaiting };
}

describe("a change to a connection while its token is being renewed", () => {
  it("a disconnect stays done: the renewal does not bring the connection back", async () => {
    const { clock, connections, connect, use, release, isWaiting } = held();
    await connect();
    clock.advance(3_600_000);
    const renewing = use().catch(() => undefined);
    await isWaiting;
    const leaving = connections.disconnect(mine, "google");
    await goOn();
    release();
    await Promise.all([renewing, leaving]);
    expect(await connections.status(mine)).toEqual([{ provider: "google", status: "disconnected" }]);
  });

  it("a new connection is not spoiled by the renewal of the old one", async () => {
    const { clock, connections, connect, use, release, isWaiting, server } = held();
    await connect();
    clock.advance(3_600_000);
    const renewing = use().catch(() => undefined);
    await isWaiting;
    const again = connect();
    await goOn();
    release();
    await Promise.all([renewing, again]);
    expect(await connections.status(mine)).toMatchObject([{ status: "active" }]);
    expect(await use()).toBe(server.access());
  });
});

const invoice = (number: string, total: number): ProcessedDocument => ({
  id: number,
  fileName: "acme.pdf",
  type: "invoice",
  status: "approved",
  fields: Object.fromEntries(Object.entries({ supplier: "Acme Supplies LLC", number, total }).map(([name, value]) => [name, { value, confidence: "high" }])),
  failedRules: [],
  corrections: [],
  createdAt: "2026-03-16T10:00:00.000Z",
});

function quickBooks() {
  const server = fakeQuickBooks("realm-1", "token", ["Acme Supplies LLC"]);
  const clock = new ManualClock("2026-03-16T10:00:00.000Z");
  let next = 0;
  const sink = quickBooksSink({
    tenantId: mine,
    company: async () => "realm-1",
    expenseAccountId: "7",
    environment: "sandbox",
    access: { use: (_, work) => work("token") },
    coordinator: new MemoryCoordinator(clock),
    clock,
    token: () => `holder-${++next}`,
    sleep: async () => new Promise((resolve) => setImmediate(resolve)),
    fetch: server.fetch,
  });
  return { server, sink };
}

describe("invoices that look alike in QuickBooks", () => {
  it("two long numbers that differ only at the end are two bills", async () => {
    const { sink, server } = quickBooks();
    await sink.export(invoice("ACME-2026-WEST-000000017", 10), "one/a");
    await sink.export(invoice("ACME-2026-WEST-000000018", 20), "one/b");
    expect(server.bills).toHaveLength(2);
    expect(server.bills.every(({ DocNumber }) => DocNumber.length <= 21)).toBe(true);
  });

  it("the same number with another amount goes to a person instead of counting as entered", async () => {
    const { sink, server } = quickBooks();
    await sink.export(invoice("INV-7", 100), "one/a");
    await expect(sink.export(invoice("INV-7", 250), "one/b")).rejects.toBeInstanceOf(HoldForReview);
    expect(server.bills).toHaveLength(1);
  });
});

describe("other ways of writing an address inside", () => {
  it.each(["HTTPS://LOCALHOST/hook", "https://LocalHost./hook", "https://%6C%6F%63%61%6C%68%6F%73%74/hook", "https://127。0。0。1/hook", "https://①②⑦.0.0.1/hook", "https://[0:0:0:0:0:ffff:7f00:1]/hook"])("is refused: %s", async (url) => {
    const fetch = guardedFetch({ resolve: async () => [{ address: "93.184.216.34", family: 4 }], transport: async () => new Response("reached") });
    await expect(fetch(url, { method: "POST", headers: {}, signal: new AbortController().signal })).rejects.toMatchObject({ code: "forbidden" });
  });
});
