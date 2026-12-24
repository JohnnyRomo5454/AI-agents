import { AppError, type TenantId } from "@ai-agents/contracts";
import { createSealer, ManualClock } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { MemoryCoordinator } from "../src/coordinator.ts";
import type { Fetch } from "../src/http/request.ts";
import { Connections } from "../src/oauth/connections.ts";
import { MemoryConnectionStore } from "../src/oauth/memory-store.ts";
import { googleProvider, quickbooksProvider } from "../src/oauth/providers.ts";
import { connectionsContract } from "../src/testing/connections-contract.ts";
import { answeringLate } from "../src/testing/fake-http.ts";
import { fakeOAuth } from "../src/testing/fake-oauth.ts";

const [mine, theirs] = ["one", "two"] as [TenantId, TenantId];
const app = { clientId: "client-id", clientSecret: "client-secret" };

describe("the connections in memory", () => {
  it.each(connectionsContract)("$name", ({ check }) =>
    check(() => {
      const clock = new ManualClock("2026-03-06T13:00:00.000Z");
      return { store: new MemoryConnectionStore(), coordinator: new MemoryCoordinator(clock), advance: (ms) => clock.advance(ms), mine, theirs };
    }),
  );
});

function world({ send }: { send?: (fetch: Fetch) => Fetch } = {}) {
  const clock = new ManualClock("2026-03-06T13:00:00.000Z");
  const server = fakeOAuth();
  const store = new MemoryConnectionStore();
  const coordinator = new MemoryCoordinator(clock);
  let next = 0;
  /** One process of the server: they share the database and nothing else. */
  const process = (): Connections =>
    new Connections({
      store,
      coordinator,
      providers: [googleProvider(app), quickbooksProvider(app)],
      sealer: createSealer("an-invented-secret-for-the-tests", "connection-tokens"),
      redirectUri: "https://panel.bright-home.test/panel/",
      clock,
      token: () => `random-${++next}`,
      sleep: async () => new Promise((resolve) => setImmediate(resolve)),
      fetch: send?.(server.fetch) ?? server.fetch,
      timeoutMs: 50,
    });
  const connections = process();
  const connect = async (tenantId = mine, provider = "google"): Promise<void> => {
    const state = new URL((await connections.start(tenantId, provider)).url).searchParams.get("state") ?? "";
    await connections.finish(tenantId, { state, code: "code", account: "realm-1" });
  };
  /** Calls the system with the token, which answers 401 to any but the one that is good. */
  const use = (from: Connections, tenantId = mine): Promise<string> =>
    from.session("google").use(tenantId, async (token) => {
      if (token !== server.access()) throw new AppError("unauthorized", "The other system answered 401");
      return token;
    });
  return { clock, server, store, process, connections, connect, use };
}

describe("connecting a system by OAuth", () => {
  it("asks with PKCE where there is, and keeps the tokens encrypted", async () => {
    const { connections, connect, store, server } = world();
    const google = new URL((await connections.start(mine, "google")).url);
    expect(google.searchParams.get("code_challenge_method")).toBe("S256");
    expect(google.searchParams.get("access_type")).toBe("offline");
    const quickbooks = new URL((await connections.start(mine, "quickbooks")).url);
    expect(quickbooks.searchParams.get("code_challenge")).toBeNull();

    await connect();
    const exchange = new URLSearchParams(server.requests[0]?.body);
    expect(exchange.get("code_verifier")?.length).toBeGreaterThanOrEqual(43);
    const stored = await store.get(mine, "google");
    expect(JSON.stringify(stored)).not.toContain("access-1");
    expect(JSON.stringify(stored)).not.toContain("refresh-1");
    expect(await connections.account(mine, "google")).toBe("realm-1");
  });

  it("takes an answer once, in time, and only for the business that started it", async () => {
    const { connections, clock } = world();
    const state = new URL((await connections.start(mine, "google")).url).searchParams.get("state") ?? "";
    await expect(connections.finish(theirs, { state, code: "code" })).rejects.toMatchObject({ code: "invalid_input" });
    await connections.finish(mine, { state, code: "code" });
    await expect(connections.finish(mine, { state, code: "code" })).rejects.toMatchObject({ code: "invalid_input" });
    const late = new URL((await connections.start(mine, "google")).url).searchParams.get("state") ?? "";
    clock.advance(11 * 60_000);
    await expect(connections.finish(mine, { state: late, code: "code" })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("renews the token once when two processes need it at the same time", async () => {
    const { connect, connections, process, use, clock, server } = world();
    await connect();
    clock.advance(3600_000);
    const other = process();
    expect(await Promise.all([use(connections), use(other), use(connections), use(other)])).toEqual(["access-2", "access-2", "access-2", "access-2"]);
    expect(server.refreshes()).toBe(1);
  });

  it("renews and tries again when the system says no to a token that looked good, once for all", async () => {
    const { connect, connections, process, use, server } = world();
    await connect();
    server.breakAccess();
    expect(await Promise.all([use(connections), use(process())])).toEqual(["access-2", "access-2"]);
    expect(server.refreshes()).toBe(1);
    expect((await connections.status(mine))[0]?.status).toBe("active");
  });

  it("marks the connection when the business takes the access away, and says so to the panel", async () => {
    const { connect, connections, use, server } = world();
    await connect();
    server.revoke();
    await expect(use(connections)).rejects.toMatchObject({ code: "unauthorized" });
    expect(await connections.status(mine)).toMatchObject([{ provider: "google", status: "expired", problem: expect.stringContaining("Connect it again") as string }, { provider: "quickbooks", status: "disconnected" }]);
    const before = server.requests.length;
    await expect(use(connections)).rejects.toMatchObject({ code: "unauthorized" });
    expect(server.requests).toHaveLength(before);

    await connect();
    expect(await use(connections)).toMatch(/^access-/);
  });

  it("does not take a slow or broken provider for a lost access", async () => {
    let late = false;
    const { connect, connections, use, clock } = world({ send: (fetch) => answeringLate(fetch, () => late) });
    await connect();
    clock.advance(3600_000);
    late = true;
    await expect(use(connections)).rejects.toMatchObject({ code: "timeout", retryable: true });
    expect((await connections.status(mine))[0]?.status).toBe("active");
  });

  it("keeps each business apart, and forgets the tokens on request", async () => {
    const { connect, connections, use, server, store } = world();
    await connect();
    await expect(use(connections, theirs)).rejects.toMatchObject({ code: "unauthorized" });
    await connections.disconnect(mine, "google");
    expect(await store.get(mine, "google")).toBeNull();
    expect(server.requests.at(-1)?.url.pathname).toBe("/revoke");
  });

  it("cannot open the tokens of one business as those of another", async () => {
    const { connect, connections, use, store } = world();
    await connect();
    const stored = await store.get(mine, "google");
    if (stored !== null) await store.save(theirs, stored);
    await expect(use(connections, theirs)).rejects.toMatchObject({ code: "internal" });
  });
});
