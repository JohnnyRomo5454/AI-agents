import assert from "node:assert/strict";
import type { Connection, ConnectionStore, Coordinator, TenantId } from "@ai-agents/contracts";

export interface ConnectionsSetup {
  store: ConnectionStore;
  coordinator: Coordinator;
  /** Moves the clock that the coordinator reads. */
  advance: (ms: number) => void;
  mine: TenantId;
  theirs: TenantId;
}
export interface ConnectionsCase {
  name: string;
  check: (create: () => ConnectionsSetup | Promise<ConnectionsSetup>) => Promise<void>;
}

const connection = (provider: string, over: Partial<Connection> = {}): Connection => ({
  provider,
  status: "active",
  secrets: "sealed",
  expiresAt: "2026-03-06T14:00:00.000Z",
  updatedAt: "2026-03-06T13:00:00.000Z",
  ...over,
});

export const connectionsContract: readonly ConnectionsCase[] = [
  {
    name: "keeps one connection for each provider of each business, and forgets it on request",
    check: async (create) => {
      const { store, mine, theirs } = await create();
      await store.save(mine, connection("quickbooks", { account: "123" }));
      await store.save(mine, connection("google"));
      await store.save(mine, connection("google", { status: "expired", problem: "Connect it again" }));
      await store.save(theirs, connection("google", { secrets: "other" }));
      assert.deepEqual(await store.get(mine, "google"), connection("google", { status: "expired", problem: "Connect it again" }));
      assert.deepEqual(await store.list(mine), [connection("google", { status: "expired", problem: "Connect it again" }), connection("quickbooks", { account: "123" })]);
      await store.delete(mine, "google");
      await store.delete(mine, "google");
      assert.equal(await store.get(mine, "google"), null);
      assert.equal((await store.get(theirs, "google"))?.secrets, "other");
    },
  },
  {
    name: "gives a pending connection once, only to its business",
    check: async (create) => {
      const { store, mine, theirs } = await create();
      const pending = { provider: "google", verifier: "sealed", expiresAt: "2026-03-06T13:10:00.000Z" };
      await store.addPending(mine, "a".repeat(64), pending);
      assert.equal(await store.takePending(theirs, "a".repeat(64)), null);
      const taken = await Promise.all([store.takePending(mine, "a".repeat(64)), store.takePending(mine, "a".repeat(64))]);
      assert.deepEqual(taken.filter((one) => one !== null), [pending]);
    },
  },
  {
    name: "gives a name to one holder at a time, until it releases it or its time runs out",
    check: async (create) => {
      const { coordinator, advance, mine, theirs } = await create();
      const taken = await Promise.all(["a", "b", "c"].map((holder) => coordinator.take(mine, "refresh", holder, 1000)));
      assert.equal(taken.filter(Boolean).length, 1);
      const first = ["a", "b", "c"][taken.indexOf(true)] ?? "";
      assert.equal(await coordinator.take(theirs, "refresh", "d", 1000), true);
      assert.equal(await coordinator.take(mine, "another", "d", 1000), true);
      await coordinator.release(mine, "refresh", "d");
      assert.equal(await coordinator.take(mine, "refresh", "d", 1000), false);
      await coordinator.release(mine, "refresh", first);
      assert.equal(await coordinator.take(mine, "refresh", "d", 1000), true);
      advance(1001);
      assert.equal(await coordinator.take(mine, "refresh", "e", 1000), true);
    },
  },
  {
    name: "remembers what was done, by business",
    check: async (create) => {
      const { coordinator, mine, theirs } = await create();
      assert.equal(await coordinator.isDone(mine, "move:1"), false);
      await coordinator.markDone(mine, "move:1");
      await coordinator.markDone(mine, "move:1");
      assert.equal(await coordinator.isDone(mine, "move:1"), true);
      assert.equal(await coordinator.isDone(theirs, "move:1"), false);
    },
  },
];
