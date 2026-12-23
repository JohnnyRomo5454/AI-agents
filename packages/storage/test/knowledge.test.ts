import type { KnowledgeStore, TenantId } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { publishDocument, useStorage } from "./helpers.ts";

const t = useStorage();
const inside = <T>(tenantId: TenantId, work: (knowledge: KnowledgeStore) => Promise<T>) => t.storage.forTenant(tenantId, ({ knowledge }) => work(knowledge));
const publish = (tenantId: TenantId, text: string, options?: Parameters<typeof publishDocument>[2]) =>
  t.storage.forTenant(tenantId, (store) => publishDocument(store, text, options));

const upload = (text: string, title = "Prices") => ({ collection: "services", title, type: "text" as const, contentHash: text, content: new TextEncoder().encode(text) });
const chunk = (text: string) => ({ text, headingPath: "", locator: "p. 1", textHash: text, words: text });

const find = (tenantId: TenantId, words: string, options: { vector?: number[]; model?: string; collections?: string[] } = {}) => {
  const { vector = [0, 0, 1], model = "m1", collections = ["services"] } = options;
  const asked = words.split(" ").map((word) => ({ word, weight: 1 }));
  return inside(tenantId, (knowledge) => knowledge.search({ collections, model, vector, words: asked, limit: 5 }));
};
const texts = (matches: Awaited<ReturnType<typeof find>>) => matches.map(({ chunk: { text } }) => text);

describe("a document", () => {
  it("uploaded again is a new version, and the same content is not", async () => {
    const tenantId = await t.newTenant();
    const first = await inside(tenantId, (knowledge) => knowledge.add(upload("one")));
    expect(first).toMatchObject({ created: true, document: { version: 1, status: "queued", title: "Prices" } });
    expect(first.document).not.toHaveProperty("liveVersion");
    const again = await inside(tenantId, (knowledge) => knowledge.add({ ...upload("one"), validUntil: "2026-06-01T00:00:00.000Z" }));
    expect(again).toMatchObject({ created: false, document: { id: first.document.id, version: 1, validUntil: "2026-06-01T00:00:00.000Z" } });
    expect(await inside(tenantId, (knowledge) => knowledge.add(upload("two")))).toMatchObject({ created: true, document: { version: 2 } });
    expect(await inside(tenantId, (knowledge) => knowledge.open(first.document.id, 1))).toBeNull();
  });

  it("uploaded five times at the same moment is saved once", async () => {
    const tenantId = await t.newTenant();
    const added = await Promise.all(Array.from({ length: 5 }, () => inside(tenantId, (knowledge) => knowledge.add(upload("one")))));
    expect(added.filter(({ created }) => created)).toHaveLength(1);
    expect(new Set(added.map(({ document }) => document.id)).size).toBe(1);
  });

  it("that failed can be uploaded again as it was", async () => {
    const tenantId = await t.newTenant();
    const { document } = await inside(tenantId, (knowledge) => knowledge.add(upload("one")));
    await inside(tenantId, (knowledge) => knowledge.fail(document.id, 1, "It is a scan"));
    expect(await inside(tenantId, (knowledge) => knowledge.get(document.id))).toMatchObject({ status: "failed", error: "It is a scan" });
    expect(await inside(tenantId, (knowledge) => knowledge.add(upload("one")))).toMatchObject({ created: true, document: { version: 2, status: "queued" } });
  });

  it("keeps answering while the next version is prepared, and when it fails", async () => {
    const tenantId = await t.newTenant();
    const id = await publish(tenantId, "cleaning 120");
    const next = await inside(tenantId, (knowledge) => knowledge.add(upload("cleaning 130")));
    await inside(tenantId, async (knowledge) => {
      await knowledge.open(id, 2);
      await knowledge.saveChunks(id, 2, [chunk("cleaning 130")], []);
    });
    expect(next.document).toMatchObject({ version: 2, liveVersion: 1 });
    expect(texts(await find(tenantId, "cleaning"))).toEqual(["cleaning 120"]);
    // It has no vectors yet, so it cannot answer.
    expect(await inside(tenantId, (knowledge) => knowledge.publish(id, 2))).toBe(false);
    await inside(tenantId, (knowledge) => knowledge.fail(id, 2, "x"));
    expect(texts(await find(tenantId, "cleaning"))).toEqual(["cleaning 120"]);
    await publish(tenantId, "cleaning 140");
    expect(texts(await find(tenantId, "cleaning"))).toEqual(["cleaning 140"]);
    expect(await t.admin("select version from knowledge_versions where tenant_id = $1", [tenantId])).toEqual([{ version: 3 }]);
  });

  it("removed leaves nothing, also what a late job wants to add", async () => {
    const tenantId = await t.newTenant();
    const id = await publish(tenantId, "cleaning 120");
    const [match] = await find(tenantId, "cleaning");
    await inside(tenantId, (knowledge) => knowledge.remove(id));
    await inside(tenantId, async (knowledge) => {
      await knowledge.saveChunks(id, 1, [chunk("late")], []);
      await knowledge.saveVectors("m1", [{ chunkId: match?.chunk.id ?? "", vector: [1, 0, 0] }]);
      expect(await knowledge.publish(id, 1)).toBe(true);
      expect(await knowledge.get(id)).toBeNull();
    });
    expect(await find(tenantId, "cleaning")).toEqual([]);
    for (const table of ["knowledge_documents", "knowledge_versions", "knowledge_chunks", "knowledge_vectors"]) {
      expect(await t.admin(`select 1 from ${table} where tenant_id = $1`, [tenantId]), table).toEqual([]);
    }
  });

  it("is listed with the rest, by collection", async () => {
    const tenantId = await t.newTenant();
    await inside(tenantId, async (knowledge) => {
      await knowledge.add(upload("a", "A"));
      await knowledge.add({ ...upload("b", "B"), collection: "internal" });
      expect((await knowledge.list({}, {})).items.map(({ title }) => title).sort()).toEqual(["A", "B"]);
      expect((await knowledge.list({ collection: "internal" }, {})).items.map(({ title }) => title)).toEqual(["B"]);
    });
  });
});

describe("the search", () => {
  it("joins what each side finds, and says where it was in each one", async () => {
    const tenantId = await t.newTenant();
    await publish(tenantId, "windows", { title: "A", vector: [1, 0, 0] });
    await publish(tenantId, "deep cleaning bh204", { title: "B", vector: [0, 1, 0] });
    const matches = await find(tenantId, "bh204", { vector: [1, 0.1, 0] });
    expect(matches).toMatchObject([
      { title: "A", vectorRank: 1, coverage: 0 },
      { title: "B", vectorRank: 2, wordRank: 1, coverage: 1 },
    ]);
    expect(matches[0]).not.toHaveProperty("wordRank");
    expect(matches[0]?.similarity).toBeCloseTo(0.995, 2);
  });

  it("finds other forms of a word in both languages, and gives more weight to what is rare", async () => {
    const tenantId = await t.newTenant();
    for (const [title, text] of Object.entries({ A: "cancelaciones de visitas", B: "visitas de limpieza", C: "visitas con garantia", D: "repairs and visits" })) {
      await publish(tenantId, text, { title });
    }
    const byTitle = Object.fromEntries((await find(tenantId, "cancelacion visita")).map(({ title, coverage }) => [title, coverage]));
    expect(byTitle.A).toBeCloseTo(1, 10);
    expect(byTitle.B).toBeLessThan(0.4);
    expect((await find(tenantId, "repair")).find(({ wordRank }) => wordRank === 1)?.title).toBe("D");
  });

  it("never sees another collection, another tenant or a document that expired", async () => {
    const [mine, theirs] = [await t.newTenant(), await t.newTenant()];
    await publish(theirs, "cleaning theirs");
    await publish(mine, "cleaning mine");
    await publish(mine, "cleaning promotion", { title: "Promotion", validUntil: new Date(t.clock.now().getTime() + 1000).toISOString() });
    expect(texts(await find(mine, "cleaning")).sort()).toEqual(["cleaning mine", "cleaning promotion"]);
    t.clock.advance(1000);
    expect(texts(await find(mine, "cleaning"))).toEqual(["cleaning mine"]);
    expect(await find(mine, "cleaning", { collections: ["internal"] })).toEqual([]);
    expect(await find(mine, "cleaning", { collections: [] })).toEqual([]);
  });

  it("works without any useful word", async () => {
    const tenantId = await t.newTenant();
    await publish(tenantId, "cleaning");
    expect(await find(tenantId, "the")).toMatchObject([{ coverage: 0, vectorRank: 1 }]);
    expect(await inside(tenantId, (knowledge) => knowledge.search({ collections: ["services"], model: "m1", vector: [1, 0, 0], words: [], limit: 5 }))).toHaveLength(1);
  });
});

describe("vectors", () => {
  it("of a text that was already paid for are copied, only inside the tenant", async () => {
    const [mine, theirs] = [await t.newTenant(), await t.newTenant()];
    await publish(mine, "same text");
    const add = (tenantId: TenantId) =>
      inside(tenantId, async (knowledge) => {
        const { document } = await knowledge.add(upload("copy", "Copy"));
        await knowledge.saveChunks(document.id, 1, [chunk("same text"), chunk("new text")], []);
        return (await knowledge.withoutVector("m1", { documentId: document.id, version: 1 }, 10)).map(({ text }) => text);
      });
    expect(await add(mine)).toEqual(["new text"]);
    expect(await add(theirs)).toEqual(["same text", "new text"]);
  });

  it("of a new model replace the old ones only when all are ready", async () => {
    const tenantId = await t.newTenant();
    await publish(tenantId, "one", { title: "A" });
    await publish(tenantId, "two", { title: "B" });
    const embed = (limit: number) =>
      inside(tenantId, async (knowledge) => {
        const pending = await knowledge.withoutVector("m2", "live", limit);
        await knowledge.saveVectors("m2", pending.map(({ id }) => ({ chunkId: id, vector: [0, 1] })));
        return knowledge.activate("m2");
      });
    expect(await embed(1)).toBe(false);
    expect(await inside(tenantId, (knowledge) => knowledge.activeModel("m2"))).toBe("m1");
    expect(await find(tenantId, "one")).toHaveLength(2);
    expect(await embed(1)).toBe(true);
    expect(await inside(tenantId, (knowledge) => knowledge.activeModel("m1"))).toBe("m2");
    expect(await find(tenantId, "one", { model: "m2", vector: [0, 1] })).toHaveLength(2);
    expect(await t.admin("select distinct model from knowledge_vectors where tenant_id = $1", [tenantId])).toEqual([{ model: "m2" }]);
  });
});
