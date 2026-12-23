import type { ConversationRef, TenantId } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { describe, it } from "vitest";
import { MemoryApprovals, MemoryLedger, memoryBudget } from "../src/index.ts";
import { runMemoryContract, type RunMemory } from "../src/testing/index.ts";

const ref = (tenant: string, conversationId: string): ConversationRef => ({ tenantId: tenant as TenantId, conversationId });

const create = (): RunMemory => {
  const clock = new ManualClock("2026-01-05T12:00:00Z");
  return {
    approvals: new MemoryApprovals(),
    ledger: new MemoryLedger(),
    reserveBudget: memoryBudget(1, clock),
    clock,
    mine: ref("a", "conv_1"),
    another: ref("a", "conv_2"),
    theirs: ref("b", "conv_3"),
  };
};

describe("what a run remembers, in memory", () => {
  it.each(runMemoryContract)("$name", ({ check }) => check(create));
});
