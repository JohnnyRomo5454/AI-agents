import { crmContract } from "@ai-agents/connectors/testing";
import type { TenantId } from "@ai-agents/contracts";
import { describe, it } from "vitest";
import { MemoryCrm } from "../bright-home/index.ts";

describe("the CRM in memory", () => {
  it.each(crmContract)("$name", ({ check }) => {
    const crm = new MemoryCrm();
    return check({ crm, tenantId: "bright-home" as TenantId, leads: async () => crm.leads.length, notes: async (leadId) => crm.notes.filter((note) => note.leadId === leadId).map(({ body }) => body) });
  });
});
