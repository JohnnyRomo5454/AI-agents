import type { TenantId } from "@ai-agents/contracts";
import { documentStoreContract } from "@ai-agents/documents/testing";
import { describe, expect, it } from "vitest";
import { talkTo, useStorage } from "./helpers.ts";

const t = useStorage();

const part = { name: "a.pdf", mediaType: "application/pdf" as const, content: new TextEncoder().encode("%PDF-1.7 secret") };

const receive = (tenantId: TenantId, id: string, conversationId?: string) => {
  const document = { id, fileName: "a.pdf", type: "unknown", status: "received" as const, fields: {}, failedRules: [], corrections: [], createdAt: t.clock.now().toISOString() };
  return t.storage.documents.receive(
    tenantId,
    { fileId: `file-${id}`, parts: [part] },
    { document: conversationId === undefined ? document : { ...document, conversationId }, work: {}, jobs: [{ type: "documents.read", payload: { documentId: id }, dedupeKey: id }] },
  );
};

const count = async (table: string, tenantId: TenantId): Promise<number> => (await t.admin(`select 1 from ${table} where tenant_id = $1`, [tenantId])).length;

describe("the documents in Postgres", () => {
  it.each(documentStoreContract.map((one) => [one.name, one] as const))("%s", async (_, { check }) => {
    await check({ store: t.storage.documents, tenantId: await t.newTenant(), otherTenantId: await t.newTenant() });
  });

  it("adds the job with the document, once", async () => {
    const tenantId = await t.newTenant();
    await receive(tenantId, "d1");
    await receive(tenantId, "d1");
    expect(await t.admin("select type from jobs where tenant_id = $1", [tenantId])).toEqual([{ type: "documents.read" }]);
  });

  it("deletes the file, the document and its key with the data of the person", async () => {
    const tenantId = await t.newTenant();
    const { id: conversationId } = await talkTo(t.storage, tenantId);
    await receive(tenantId, "d1", conversationId);
    await t.storage.documents.claim(tenantId, "k", "d1");
    await t.storage.forTenant(tenantId, (store) => store.privacy.eraseCustomer("whatsapp", "555-0101"));
    for (const table of ["document_files", "document_parts", "documents", "document_keys", "jobs"]) expect(await count(table, tenantId), table).toBe(0);
  });

  it("deletes old files with their documents, and keeps what is recent", async () => {
    const tenantId = await t.newTenant({ retentionDays: 30 });
    await receive(tenantId, "old");
    t.clock.advance(31 * 24 * 60 * 60_000);
    await receive(tenantId, "new");
    await t.storage.cleanUp();
    expect((await t.admin("select id from document_files where tenant_id = $1", [tenantId])).map((row) => (row as { id: string }).id)).toEqual(["file-new"]);
    expect(await count("document_parts", tenantId)).toBe(1);
    expect(await count("documents", tenantId)).toBe(1);
  });
});
