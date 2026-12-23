import type { TenantId } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { describe, it } from "vitest";
import { MemoryDocumentStore } from "../src/index.ts";
import { documentStoreContract } from "../src/testing/index.ts";

describe("the store in memory", () => {
  it.each(documentStoreContract.map((one) => [one.name, one] as const))("%s", async (_, { check }) => {
    const store = new MemoryDocumentStore(new ManualClock("2026-05-01T15:00:00.000Z"));
    await check({ store, tenantId: "a" as TenantId, otherTenantId: "b" as TenantId });
  });
});
