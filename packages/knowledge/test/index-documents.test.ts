import { AppError, type TenantId } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { makePdf } from "../demo/make-files.ts";
import { CountingEmbeddings, bytes, useKnowledge } from "./helpers.ts";

const t = useKnowledge();
const HOURS = "# Hours\n\nWe open from Monday to Friday at 8:00 am.";

const costs = (tenantId: TenantId) => t.storage.forTenant(tenantId, ({ costs }) => costs.totalSince("2026-01-01T00:00:00Z"));

describe("indexing a document", () => {
  it("answers at once and does the work in a job, with its cost", async () => {
    const tenantId = await t.newTenant();
    const { knowledge, worker, get, search, embeddings } = t.open();
    const uploaded = await knowledge.ingest(tenantId, { collection: "public", title: " Opening\u200b hours ", type: "markdown", content: bytes(HOURS) });
    expect(uploaded).toMatchObject({ title: "Opening hours", status: "queued", version: 1 });
    expect(await search(tenantId, "When do you open on Monday?")).toEqual({ hits: [], answerable: false });
    await worker.runDue();
    expect(await get(tenantId, uploaded.id)).toMatchObject({ status: "ready", liveVersion: 1 });
    // The vector also knows what document and section the text is from.
    expect(embeddings.sent).toEqual(["Opening hours\nHours\nWe open from Monday to Friday at 8:00 am."]);
    expect(await costs(tenantId)).toBeGreaterThan(0);
    expect((await search(tenantId, "When do you open on Monday?")).hits[0]?.citation).toEqual({
      documentId: uploaded.id,
      title: "Opening hours",
      locator: "Hours",
      quote: "We open from Monday to Friday at 8:00 am.",
    });
  });

  it("does not pay twice: not for the same file, nor for the parts that did not change", async () => {
    const tenantId = await t.newTenant();
    const { add, embeddings, alerts } = t.open();
    const first = await add(tenantId, "Hours", `${HOURS}\n\n# Phone\n\nCall 555-0142.`);
    const again = await add(tenantId, "Hours", `${HOURS}\n\n# Phone\n\nCall 555-0142.`);
    expect(again).toEqual(first);
    expect(embeddings.sent).toHaveLength(2);
    const changed = await add(tenantId, "Hours", `${HOURS}\n\n# Phone\n\nCall 555-0143.`);
    expect(changed).toMatchObject({ id: first.id, version: 2, liveVersion: 2 });
    expect(embeddings.sent.slice(2)).toEqual(["Hours\nPhone\nCall 555-0143."]);
    expect(alerts).toEqual([]);
  });

  it("uploaded several times at once is done once", async () => {
    const tenantId = await t.newTenant();
    const { knowledge, worker, embeddings } = t.open();
    const input = { collection: "public", title: "Hours", type: "markdown" as const, content: bytes(HOURS) };
    const all = await Promise.all(Array.from({ length: 4 }, () => knowledge.ingest(tenantId, input)));
    await worker.runDue();
    expect(new Set(all.map(({ id, version }) => `${id} ${version}`)).size).toBe(1);
    expect(embeddings.sent).toHaveLength(1);
  });

  it("changed twice before the first one ends keeps only the last", async () => {
    const tenantId = await t.newTenant();
    const { knowledge, worker, search, get } = t.open();
    const upload = (hour: number) => knowledge.ingest(tenantId, { collection: "public", title: "Hours", type: "text", content: bytes(`On Monday we open at ${hour}:00 am`) });
    const { id } = await upload(8);
    await upload(9);
    await upload(10);
    await worker.runDue();
    expect(await get(tenantId, id)).toMatchObject({ version: 3, liveVersion: 3, status: "ready" });
    const { hits } = await search(tenantId, "When do you open on Monday?");
    expect(hits.map(({ chunk: { text } }) => text)).toEqual(["On Monday we open at 10:00 am"]);
  });

  it("goes on where it was after a cut, without paying again for what is saved", async () => {
    const tenantId = await t.newTenant();
    const { add, embeddings, worker, get, alerts } = t.open();
    // More than one batch: the second one fails the first time.
    let calls = 0;
    embeddings.before = () => {
      if (++calls === 2) throw new AppError("unavailable", "The provider is down");
    };
    const text = Array.from({ length: 80 }, (_, index) => `# Section ${index}\n\nText number ${index}.`).join("\n\n");
    const document = await add(tenantId, "Long", text);
    expect(document.status).toBe("processing");
    t.clock.advance(60 * 60_000);
    await worker.runDue();
    expect(await get(tenantId, document.id)).toMatchObject({ status: "ready" });
    expect(embeddings.sent).toHaveLength(80);
    expect(new Set(embeddings.sent).size).toBe(80);
    expect(alerts).toEqual([]);
  });

  it("that never works says it to who uploaded it, and the previous version goes on", async () => {
    const tenantId = await t.newTenant();
    const { add, embeddings, worker, get, search, alerts } = t.open();
    await add(tenantId, "Hours", HOURS);
    embeddings.before = (texts) => {
      if (texts.some((text) => text.includes("9:00"))) throw new AppError("unavailable", "Secret detail of the provider");
    };
    const { id } = await add(tenantId, "Hours", HOURS.replace("8:00", "9:00"));
    for (let attempt = 0; attempt < 6; attempt++) {
      t.clock.advance(24 * 60 * 60_000);
      await worker.runDue();
    }
    const document = await get(tenantId, id);
    expect(document).toMatchObject({ status: "failed", version: 2, liveVersion: 1 });
    expect(document?.error).toMatch(/Upload it again/);
    expect(document?.error).not.toMatch(/Secret/);
    expect(alerts).toHaveLength(1);
    expect((await search(tenantId, "When do you open on Monday?")).hits[0]?.chunk.text).toContain("8:00");
  });

  it("that cannot be read is its owner's problem: a clear message, no retries and no alert", async () => {
    const tenantId = await t.newTenant();
    const { add, alerts, embeddings } = t.open();
    const scan = await add(tenantId, "Contract", makePdf([{ hasImage: true }, { hasImage: true }]), { type: "pdf" });
    expect(scan).toMatchObject({ status: "failed", error: expect.stringContaining("scan") as string });
    expect(await add(tenantId, "Broken", bytes("%PDF-1.4 nothing else"), { type: "pdf" })).toMatchObject({ status: "failed", error: expect.stringContaining("not a PDF") as string });
    expect(alerts).toEqual([]);
    expect(embeddings.sent).toEqual([]);
  });

  it("without budget waits for the next day, and nothing is lost", async () => {
    const tenantId = await t.newTenant(0.00001);
    const { add, worker, get, alerts } = t.open();
    const document = await add(tenantId, "Hours", HOURS);
    expect(document.status).toBe("processing");
    // It does not spend its attempts in the meantime.
    for (let hour = 1; hour <= 8; hour++) {
      t.clock.advance(60 * 60_000);
      await worker.runDue();
    }
    expect((await get(tenantId, document.id))?.status).toBe("processing");
    await t.storage.saveTenant(tenantId, { name: "Bright Home", dailyBudgetUsd: 1, retentionDays: null });
    t.clock.advance(24 * 60 * 60_000);
    await worker.runDue();
    expect((await get(tenantId, document.id))?.status).toBe("ready");
    expect(alerts).toEqual([]);
  });

  it("rejects what is not valid before saving anything", async () => {
    const tenantId = await t.newTenant();
    const { knowledge } = t.open({ limits: { maxBytes: 100 } });
    const valid = { collection: "public", title: "Hours", type: "text" as const, content: bytes("Hi") };
    for (const change of [{ title: " \u200b " }, { collection: "" }, { content: new Uint8Array() }, { content: new Uint8Array(101) }, { validUntil: "tomorrow" }, { type: "exe" as "pdf" }]) {
      await expect(knowledge.ingest(tenantId, { ...valid, ...change })).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect((await t.storage.forTenant(tenantId, (store) => store.knowledge.list({}, { limit: 5 }))).items).toEqual([]);
  });

  it("rejects vectors that are not complete, as if the provider had failed", async () => {
    const tenantId = await t.newTenant();
    const broken = new CountingEmbeddings();
    broken.embed = async (texts) => ({ vectors: texts.map(() => [1, 2, 3]), inputTokens: 1 });
    const { add } = t.open({ embeddings: [broken] });
    expect(await add(tenantId, "Hours", HOURS)).toMatchObject({ status: "processing" });
  });
});

describe("another embedding model", () => {
  const oldModel = new CountingEmbeddings({ dimensions: 128 });
  const newModel = new CountingEmbeddings({ dimensions: 256 });

  it("is prepared while the old one answers, and changes at the end", async () => {
    const tenantId = await t.newTenant();
    const before = t.open({ embeddings: [oldModel] });
    await before.add(tenantId, "Hours", HOURS);
    await before.add(tenantId, "Phone", "Call 555-0142.");

    const after = t.open({ embeddings: [newModel, oldModel] });
    await after.knowledge.changeModel(tenantId);
    const answers: unknown[] = [];
    // In the middle of the reindexing, both servers answer, and a document changes.
    newModel.before = async (texts) => {
      if (texts.length < 2) return;
      newModel.before = undefined;
      for (const server of [before, after]) answers.push((await server.search(tenantId, "When do you open on Monday?")).hits[0]?.chunk.text);
      await after.knowledge.ingest(tenantId, { collection: "public", title: "Phone", type: "text", content: bytes("Call 555-0143.") });
    };
    await after.worker.runDue();
    expect(answers).toEqual(Array(2).fill("We open from Monday to Friday at 8:00 am."));
    expect(await t.storage.forTenant(tenantId, (store) => store.knowledge.activeModel("x"))).toBe(newModel.model);
    expect((await after.search(tenantId, "When do you open on Monday?")).answerable).toBe(true);
    expect((await after.search(tenantId, "phone to call")).hits[0]?.chunk.text).toBe("Call 555-0143.");
    // The server that does not know the new model says it, instead of comparing vectors of two models.
    await expect(before.search(tenantId, "Monday")).rejects.toMatchObject({ code: "not_supported" });
    const paid = newModel.sent.length;
    await after.knowledge.changeModel(tenantId);
    await after.worker.runDue();
    expect(newModel.sent).toHaveLength(paid);
  });

  it("needs its numbers and its price before starting", () => {
    expect(() => t.open({ tunings: {} })).toThrow(/not adjusted for the model/);
    expect(() => t.open({ prices: {} })).toThrow(/price/i);
  });
});
