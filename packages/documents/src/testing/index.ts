/** Public entry "@ai-agents/documents/testing": what every `DocumentStore` has to do, in memory or in a database. */
import assert from "node:assert/strict";
import { AppError, type DocumentStore, type ProcessedDocument, type TenantId } from "@ai-agents/contracts";

export interface StoreUnderTest {
  store: DocumentStore;
  /** Two businesses that exist and have nothing yet. */
  tenantId: TenantId;
  otherTenantId: TenantId;
}

export interface StoreCase {
  name: string;
  check: (under: StoreUnderTest) => Promise<void>;
}

const AT = "2026-05-01T15:00:00.000Z";

const documentOf = (id: string, changes: Partial<ProcessedDocument> = {}): ProcessedDocument => ({
  id,
  fileName: "invoice.pdf",
  type: "unknown",
  status: "received",
  fields: {},
  failedRules: [],
  corrections: [],
  warnings: [],
  createdAt: AT,
  revision: 1,
  ...changes,
});

const parts = [
  { name: "a.png", mediaType: "image/png" as const, content: new Uint8Array([1, 0, 255]) },
  { name: "b.jpg", mediaType: "image/jpeg" as const, content: new Uint8Array([2]) },
];

const receive = ({ store, tenantId }: StoreUnderTest, id: string, changes: Partial<ProcessedDocument> = {}) =>
  store.receive(tenantId, { fileId: `file-${id}`, parts }, { document: documentOf(id, changes), work: { step: "read" }, jobs: [{ type: "documents.read", payload: { documentId: id }, dedupeKey: `read:${id}` }] });

const notFound = async (work: Promise<unknown>): Promise<void> => {
  await assert.rejects(work, (error: unknown) => error instanceof AppError && error.code === "not_found");
};

export const documentStoreContract: readonly StoreCase[] = [
  {
    name: "saves a file and its document once, also when it arrives again at the same time",
    check: async (under) => {
      const [first, second] = await Promise.all([receive(under, "d1"), receive(under, "d1", { fileName: "other.pdf" })]);
      assert.equal([first, second].filter(({ created }) => created).length, 1);
      assert.deepEqual(first.record.document.fileName, second.record.document.fileName);
      assert.equal((await under.store.list(under.tenantId, {}, {})).items.length, 1);
    },
  },
  {
    name: "gives the parts of a file back as they arrived, in their order",
    check: async (under) => {
      await receive(under, "d1");
      assert.deepEqual(await under.store.parts(under.tenantId, "file-d1"), parts);
    },
  },
  {
    name: "shows nothing of one business to another",
    check: async (under) => {
      const { store, otherTenantId } = under;
      await receive(under, "d1");
      await store.claim(under.tenantId, "invoice|acme|1", "d1");
      assert.equal(await store.get(otherTenantId, "d1"), null);
      assert.deepEqual(await store.parts(otherTenantId, "file-d1"), []);
      assert.deepEqual((await store.list(otherTenantId, {}, {})).items, []);
      assert.equal(await store.owner(otherTenantId, "invoice|acme|1"), null);
      await notFound(store.change(otherTenantId, "d1", (record) => ({ document: record.document, work: {} })));
      await store.release(otherTenantId, "d1");
      assert.equal(await store.owner(under.tenantId, "invoice|acme|1"), "d1");
    },
  },
  {
    name: "saves a change with its work, and nothing when the change says null or fails",
    check: async (under) => {
      const { store, tenantId } = under;
      await receive(under, "d1");
      await store.change(tenantId, "d1", ({ document }) => ({ document: { ...document, status: "processing" }, work: { step: "classify" } }));
      await store.change(tenantId, "d1", () => null);
      await assert.rejects(
        store.change(tenantId, "d1", () => {
          throw new Error("it stops here");
        }),
      );
      const record = await store.get(tenantId, "d1");
      assert.equal(record?.document.status, "processing");
      assert.deepEqual(record.work, { step: "classify" });
      assert.equal(record.fileId, "file-d1");
      await notFound(store.change(tenantId, "nobody", () => null));
    },
  },
  {
    name: "never changes which document it is, or when it arrived",
    check: async (under) => {
      const { store, tenantId } = under;
      await receive(under, "d1");
      await store.change(tenantId, "d1", ({ document }) => ({ document: { ...document, id: "d9", createdAt: "2000-01-01T00:00:00.000Z" }, work: {} }));
      const record = await store.get(tenantId, "d1");
      assert.equal(record?.document.id, "d1");
      assert.equal(record.document.createdAt, AT);
      assert.equal(await store.get(tenantId, "d9"), null);
    },
  },
  {
    name: "adds the other documents of a file once",
    check: async (under) => {
      const { store, tenantId } = under;
      await receive(under, "d1");
      const split = (status: ProcessedDocument["status"]) =>
        store.change(tenantId, "d1", ({ document }) => ({ document, work: {}, add: [{ document: documentOf("d1-2", { status }), work: { step: "extract" } }] }));
      await split("processing");
      await split("failed");
      const other = await store.get(tenantId, "d1-2");
      assert.equal(other?.document.status, "processing");
      assert.equal(other.fileId, "file-d1");
    },
  },
  {
    name: "lists by status and by type, in pages",
    check: async (under) => {
      const { store, tenantId } = under;
      await receive(under, "d1", { type: "invoice", status: "approved" });
      await receive(under, "d2", { type: "invoice", status: "needs_review" });
      await receive(under, "d3", { type: "intake-form", status: "needs_review" });
      const ids = async (filter: Parameters<DocumentStore["list"]>[1]) => (await store.list(tenantId, filter, {})).items.map(({ id }) => id).sort();
      assert.deepEqual(await ids({ status: "needs_review" }), ["d2", "d3"]);
      assert.deepEqual(await ids({ type: "invoice" }), ["d1", "d2"]);
      assert.deepEqual(await ids({ type: "invoice", status: "approved" }), ["d1"]);
      const first = await store.list(tenantId, {}, { limit: 2 });
      const second = await store.list(tenantId, {}, { limit: 2, cursor: first.nextCursor ?? "" });
      assert.deepEqual([...first.items, ...second.items].map(({ id }) => id).sort(), ["d1", "d2", "d3"]);
      assert.equal(second.nextCursor, undefined);
    },
  },
  {
    name: "gives a key to the first that asks, also at the same time, until it is given back",
    check: async (under) => {
      const { store, tenantId, otherTenantId } = under;
      await receive(under, "d1");
      await receive(under, "d2");
      const owners = await Promise.all([store.claim(tenantId, "k", "d1"), store.claim(tenantId, "k", "d2")]);
      assert.equal(new Set(owners).size, 1);
      const [owner = ""] = owners;
      assert.equal(await store.claim(tenantId, "k", owner), owner);
      assert.equal(await store.owner(otherTenantId, "k"), null);
      await store.release(tenantId, owner);
      assert.equal(await store.owner(tenantId, "k"), null);
      const next = owner === "d1" ? "d2" : "d1";
      assert.equal(await store.claim(tenantId, "k", next), next);
    },
  },
];

export * from "./sink-contract.ts";
