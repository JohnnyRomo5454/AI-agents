/* What a person does with what waits: correct, approve, reject, say the type. Who did what stays written. */
import { describe, expect, it } from "vitest";
import { accuracy } from "@ai-agents/documents";
import { definitions } from "../definitions/index.ts";
import { bill, type Bill } from "../testset/layouts.ts";
import { textPdf } from "../testset/write.ts";
import { useWorld } from "./world.ts";

const world = useWorld();

const BILL: Bill = { layout: "classic", supplier: "Acme Supplies", number: "INV-7", issued: "2026-03-15", currency: "USD", lines: [["Mop", 2, 45]] };
const pdfOf = (changes: Partial<Bill> = {}): Uint8Array => textPdf(bill({ ...BILL, ...changes }).pages);
/** A total that does not add up: 91 for two mops at 45. */
const WRONG = { total: 91 };

describe("correcting", () => {
  it("looks at the rules again, keeps who changed what, and only approving sends it", async () => {
    const w = await world();
    const waiting = await w.process(pdfOf(WRONG));
    expect(waiting.failedRules.map(({ id }) => id)).toEqual(["total"]);

    const corrected = await w.review.correct(w.tenantId, waiting.id, [{ field: "total", value: "90.00" }], "user:ana");
    expect(corrected).toMatchObject({ status: "needs_review", failedRules: [] });
    expect(corrected.fields.total).toEqual({ value: 90, confidence: "high" });
    expect(corrected.fields.subtotal?.confidence).toBe("high");
    expect(corrected.corrections).toEqual([{ field: "total", from: 91, to: 90, by: "user:ana", at: w.clock.now().toISOString() }]);
    expect(await w.exported()).toEqual([]);

    const approved = await w.review.approve(w.tenantId, waiting.id, { by: "user:ana", revision: corrected.revision ?? 0 });
    expect(approved).toMatchObject({ status: "approved", decision: { action: "approved", by: "user:ana" } });
    await w.drain();
    expect((await w.get(waiting.id)).status).toBe("exported");
    expect(await w.readExport(`${waiting.id}.json`)).toContain('"approvedBy": "user:ana"');
    expect(w.logs.some((line) => line.includes("A person approved a document") && line.includes("user:ana"))).toBe(true);
  });

  it("can add a row that was missed and remove one", async () => {
    const w = await world({ change: (reading) => ({ fields: reading.fields.filter(({ name }) => !name.startsWith("lines.1.")) }) });
    const waiting = await w.process(pdfOf({ lines: [["Mop", 2, 45], ["Bucket", 1, 10]] }));
    expect(waiting.status).toBe("needs_review");

    const added = await w.review.correct(w.tenantId, waiting.id, [
      { field: "lines.1.description", value: "Bucket" },
      { field: "lines.1.quantity", value: 1 },
      { field: "lines.1.unitPrice", value: "10.00" },
      { field: "lines.1.amount", value: 10 },
    ], "user:ana");
    expect(added.failedRules).toEqual([]);

    const removed = await w.review.correct(w.tenantId, waiting.id, ["description", "quantity", "unitPrice", "amount"].map((column) => ({ field: `lines.1.${column}`, value: null })), "user:ana");
    expect(Object.keys(removed.fields).filter((name) => name.startsWith("lines.1."))).toEqual([]);
    expect(removed.failedRules.length).toBeGreaterThan(0);
  });

  it("refuses a field that does not exist and a value that is not one", async () => {
    const w = await world();
    const waiting = await w.process(pdfOf(WRONG));
    for (const [field, value] of [["salary", "1"], ["total", "about 90"], ["total", "1,234"], ["total", true], ["issueDate", "03/04/2026"], ["lines.0.price", "1"], ["__proto__", "1"]] as const) {
      await expect(w.review.correct(w.tenantId, waiting.id, [{ field, value }], "user:ana"), `${field} ${String(value)}`).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect((await w.get(waiting.id)).corrections).toEqual([]);
  });

  it("that gives it the number of another makes it a duplicate", async () => {
    const w = await world();
    const original = await w.process(pdfOf({ number: "INV-1" }));
    const waiting = await w.process(pdfOf({ number: "INV-2", ...WRONG }));
    const corrected = await w.review.correct(w.tenantId, waiting.id, [{ field: "number", value: "INV-1" }, { field: "total", value: 90 }], "user:ana");
    expect(corrected).toMatchObject({ status: "duplicate", duplicateOf: original.id });
  });
});

describe("approving and rejecting", () => {
  it("with a rule that fails needs saying it on purpose", async () => {
    const w = await world();
    const waiting = await w.process(pdfOf(WRONG));
    const approval = { by: "user:ana", revision: waiting.revision ?? 0 };
    await expect(w.review.approve(w.tenantId, waiting.id, approval)).rejects.toThrow("It should add up to 90.00");
    expect((await w.review.approve(w.tenantId, waiting.id, { ...approval, anyway: true })).status).toBe("approved");
  });

  it("what changed after it was seen is not approved, and two clicks send once", async () => {
    const w = await world({ policy: { mode: "review_all" } });
    const waiting = await w.process(pdfOf());
    const seen = waiting.revision ?? 0;
    await w.review.correct(w.tenantId, waiting.id, [{ field: "supplier", value: "Acme Supply" }], "user:leo");
    await expect(w.review.approve(w.tenantId, waiting.id, { by: "user:ana", revision: seen })).rejects.toMatchObject({ code: "conflict" });

    const current = (await w.get(waiting.id)).revision ?? 0;
    const results = await Promise.allSettled([1, 2].map(() => w.review.approve(w.tenantId, waiting.id, { by: "user:ana", revision: current })));
    expect(results.some(({ status }) => status === "fulfilled")).toBe(true);
    await w.drain();
    await w.review.approve(w.tenantId, waiting.id, { by: "user:ana", revision: current });
    await w.drain();
    expect(await w.exported()).toHaveLength(2);
    expect(await w.admin("select 1 from jobs where type = 'documents.export'")).toHaveLength(1);
  });

  it("a rejected one gives its number back, so the right copy is not a repetition", async () => {
    const w = await world();
    const waiting = await w.process(pdfOf(WRONG));
    const rejected = await w.review.reject(w.tenantId, waiting.id, { by: "user:ana", note: "Wrong total: asked for another" });
    expect(rejected).toMatchObject({ status: "rejected", decision: { action: "rejected", by: "user:ana" } });
    expect((await w.review.reject(w.tenantId, waiting.id, { by: "user:leo" })).decision?.by).toBe("user:ana");

    expect((await w.process(pdfOf())).status).toBe("exported");
    await expect(w.review.approve(w.tenantId, waiting.id, { by: "user:ana", revision: rejected.revision ?? 0 })).rejects.toMatchObject({ code: "conflict" });
  });

  it("what was sent cannot be changed any more", async () => {
    const w = await world();
    const sent = await w.process(pdfOf());
    await expect(w.review.correct(w.tenantId, sent.id, [{ field: "total", value: 1 }], "user:ana")).rejects.toMatchObject({ code: "conflict" });
    await expect(w.review.reject(w.tenantId, sent.id, { by: "user:ana" })).rejects.toMatchObject({ code: "conflict" });
    await expect(w.review.retry(w.tenantId, sent.id, "user:ana")).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("the number that a document owns", () => {
  it("goes to the copy that a person approves, so a third copy is still a repetition", async () => {
    const w = await world();
    const original = await w.process(pdfOf(WRONG));
    const copy = await w.process(pdfOf({ layout: "modern" }));
    await w.review.reject(w.tenantId, original.id, { by: "user:ana" });
    const seen = await w.get(copy.id);
    await w.review.approve(w.tenantId, copy.id, { by: "user:ana", revision: seen.revision ?? 0, anyway: true });
    await w.drain();

    expect(await w.process(pdfOf({ supplier: "ACME Supplies" }))).toMatchObject({ status: "duplicate", duplicateOf: copy.id });
    expect(await w.exported()).toHaveLength(2);
  });

  it.each(["Acme Supplies, L.L.C.", "Acme Supplies S.L.", "Acme Supplies GmbH", "ACME SUPPLIES, INC."])("is the same when the company is written %s", async (supplier) => {
    const w = await world();
    const original = await w.process(pdfOf());
    expect(await w.process(pdfOf({ supplier, layout: "modern" }))).toMatchObject({ status: "duplicate", duplicateOf: original.id });
  });

  it("does not take a part of its number for the ending of a company", async () => {
    const w = await world();
    await w.process(pdfOf({ number: "CO-123" }));
    expect((await w.process(pdfOf({ number: "123" }))).status).toBe("exported");
  });

  it("is only the one that stayed, when two people correct it at once", async () => {
    const w = await world();
    const waiting = await w.process(pdfOf(WRONG));
    const results = await Promise.allSettled(["INV-100", "INV-200"].map((value) => w.review.correct(w.tenantId, waiting.id, [{ field: "number", value }], "user:ana")));

    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    const saved = await w.get(waiting.id);
    expect(await w.admin("select key from document_keys where tenant_id = $1", [w.tenantId])).toEqual([{ key: saved.duplicateKey }]);
  });
});

describe("saying what a document is", () => {
  it("reads it again as that", async () => {
    const w = await world();
    const written = bill(BILL).pages[0] ?? [];
    const unknown = await w.process(textPdf([written.slice(1)]));
    expect(unknown).toMatchObject({ type: "unknown", status: "needs_review" });
    await expect(w.review.approve(w.tenantId, unknown.id, { by: "user:ana", revision: unknown.revision ?? 0 })).rejects.toMatchObject({ code: "conflict" });
    await expect(w.review.setType(w.tenantId, unknown.id, "recipe", "user:ana")).rejects.toMatchObject({ code: "invalid_input" });

    await w.review.setType(w.tenantId, unknown.id, "invoice", "user:ana");
    await w.drain();
    expect(await w.get(unknown.id)).toMatchObject({ type: "invoice", status: "exported" });
  });
});

describe("how right the reading is", () => {
  it("is measured by field and by supplier with what people changed", async () => {
    const w = await world({ policy: { mode: "review_all" } });
    for (const [number, supplier, fix] of [["INV-1", "Acme Supplies", "Acme Supplies Co"], ["INV-2", "Acme Supplies", undefined], ["INV-3", "Lone Star", undefined]] as const) {
      const waiting = await w.process(pdfOf({ number, supplier }));
      const seen = fix === undefined ? waiting : await w.review.correct(w.tenantId, waiting.id, [{ field: "supplier", value: fix }], "user:ana");
      await w.review.approve(w.tenantId, waiting.id, { by: "user:ana", revision: seen.revision ?? 0 });
    }
    // One that nobody looked at does not count.
    await w.process(pdfOf({ number: "INV-4" }));

    const report = await accuracy(w.storage.documents, w.tenantId, definitions);
    expect(report.documents).toBe(3);
    expect(report.fields["invoice.supplier"]).toEqual({ read: 3, corrected: 1 });
    expect(report.fields["invoice.lines.amount"]).toEqual({ read: 3, corrected: 0 });
    expect(report.suppliers["Acme Supplies Co"]?.corrected).toBe(1);
    expect(report.suppliers["Lone Star"]?.corrected).toBe(0);
  });
});

describe("deleting a person", () => {
  it("takes their documents with them", async () => {
    const w = await world();
    const conversation = await w.storage.forTenant(w.tenantId, async (store) => {
      await store.agents.save({ id: "a", name: "a", purpose: "a", instructions: "a", tone: "a", languages: ["en"], tools: [], collections: [], limits: { maxSteps: 1, maxToolCalls: 1, maxCostUsd: 1, timeoutMs: 1000 }, handoff: { maxUnanswered: 1, sensitiveTopics: [], message: { en: "x", es: "x" } }, greeting: { en: "Hi, I am an AI assistant.", es: "Hola, soy un asistente de IA." } } as never);
      return store.conversations.create({ channel: "whatsapp", agentId: "a", agentVersion: 1, customer: { channelUserId: "555-0101" }, language: "en", status: "ai" });
    });
    await w.send([{ name: "a.pdf", content: textPdf([...bill(BILL).pages, ["PURCHASE ORDER", "PO number: P-1", "Total 5.00"]]) }], conversation.id);
    await w.drain();
    expect(await w.all()).toHaveLength(2);

    await w.storage.forTenant(w.tenantId, (store) => store.privacy.eraseCustomer("whatsapp", "555-0101"));
    expect(await w.all()).toEqual([]);
    expect(await w.admin("select 1 from document_files where tenant_id = $1", [w.tenantId])).toEqual([]);
  });
});
