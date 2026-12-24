import { connectionsContract } from "@ai-agents/connectors/testing";
import { describe, it } from "vitest";
import { useStorage } from "./helpers.ts";

const t = useStorage();

describe("connections and shared work in Postgres", () => {
  it.each(connectionsContract.map((one) => [one.name, one] as const))("%s", async (_, { check }) => {
    const [mine, theirs] = [await t.newTenant(), await t.newTenant()];
    await check(() => ({ store: t.storage.connections, coordinator: t.storage.coordinator, advance: (ms) => t.clock.advance(ms), mine, theirs }));
  });
});
