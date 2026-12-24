/** What every `CrmPort` has to do: a lead or a note that is sent again is written once. */
import assert from "node:assert/strict";
import type { CrmPort, LeadInput, TenantId } from "@ai-agents/contracts";

export interface CrmUnderTest {
  crm: CrmPort;
  tenantId: TenantId;
  /** How many leads the CRM holds now. */
  leads: () => Promise<number>;
  /** The text of every note of a lead. */
  notes: (leadId: string) => Promise<string[]>;
}

export interface CrmCase {
  name: string;
  check: (under: CrmUnderTest) => Promise<void>;
}

const leadOf = (name: string): LeadInput => ({ firstName: name, email: `${name.toLowerCase()}@example.test`, message: "A quote, please", source: "web", conversationId: `conversation-${name}` });

export const crmContract: readonly CrmCase[] = [
  {
    name: "writes a lead once, however often and however many at once",
    check: async ({ crm, tenantId, leads }) => {
      const [first, second] = await Promise.all([crm.createLead(tenantId, leadOf("Ana"), "k1"), crm.createLead(tenantId, leadOf("Ana"), "k1")]);
      assert.ok(first.externalId.length > 0);
      assert.equal(second.externalId, first.externalId);
      assert.equal((await crm.createLead(tenantId, leadOf("Ana"), "k1")).externalId, first.externalId);
      assert.equal(await leads(), 1);
    },
  },
  {
    name: "keeps the leads of two people apart",
    check: async ({ crm, tenantId, leads }) => {
      const ana = await crm.createLead(tenantId, leadOf("Ana"), "k1");
      const ben = await crm.createLead(tenantId, leadOf("Ben"), "k2");
      assert.notEqual(ana.externalId, ben.externalId);
      assert.equal(await leads(), 2);
    },
  },
  {
    name: "writes a note once",
    check: async ({ crm, tenantId, notes }) => {
      const { externalId } = await crm.createLead(tenantId, leadOf("Ana"), "k1");
      await crm.addNote(tenantId, { leadId: externalId, body: "Call after five" }, "n1");
      await crm.addNote(tenantId, { leadId: externalId, body: "Call after five" }, "n1");
      assert.equal((await notes(externalId)).filter((body) => body === "Call after five").length, 1);
    },
  },
];
