import type { ChunkMatch, TenantId } from "@ai-agents/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { scoreOf, toResult, type SearchTuning } from "../src/index.ts";
import { toCandidates } from "../src/rank.ts";
import { bestStatement, claimOf, contradicts, quoteOf } from "../src/statements.ts";
import { useKnowledge } from "./helpers.ts";

const t = useKnowledge();
const DAY = 24 * 60 * 60_000;

const priceTable = (from: number, rows: number): string =>
  ["Code;Service;Price", ...Array.from({ length: rows }, (_, index) => `BH-${from + index};${["Kitchen", "Bathroom", "Garage", "Terrace"][index % 4]} job number ${index};$${1000 + index * 7}`)].join("\n");

describe("a search", () => {
  let tenantId: TenantId;
  let base: ReturnType<typeof t.open>;
  beforeAll(async () => {
    tenantId = await t.newTenant();
    base = t.open();
    await base.add(tenantId, "Refunds", "# Reembolsos\n\nEl reembolso tarda de 5 a 7 días hábiles.");
    await base.add(tenantId, "Prices", priceTable(200, 120), { type: "csv" });
    await base.add(tenantId, "Hours", "# Horario\n\nLos sábados abrimos de 9:00 a 14:00.\n\n# Domingos\n\nLos domingos está cerrado.");
    await base.add(tenantId, "Team notes", "The code of the alarm is 4321.", { collection: "internal" });
  });
  const first = async (query: string, more: Parameters<typeof base.search>[2] = {}) => (await base.search(tenantId, query, more)).hits[0];

  it("in a long table gives each price with its own service", async () => {
    for (const index of [0, 37, 78, 119]) {
      const hit = await first(`How much is BH-${200 + index}?`);
      expect(hit?.citation.quote).toMatch(new RegExp(`^Code: BH-${200 + index} \\| Service: \\w+ job number ${index} \\| Price: \\$${1000 + index * 7}$`));
      const [, from, to] = /^rows (\d+)–(\d+)$/.exec(hit?.citation.locator ?? "") ?? [];
      expect(Number(from) <= index + 2 && index + 2 <= Number(to)).toBe(true);
    }
  });

  it.each(["BH-204", "bh204", "Bh 204"])("finds an exact code written as %s", async (code) => {
    expect((await first(`¿Cuánto cuesta ${code}?`))?.citation.quote).toContain("BH-204");
  });

  it("finds the same thing said with another word, with accents or without them", async () => {
    for (const query of ["¿Cuánto tarda una devolución?", "cuanto tarda la DEVOLUCION", "¿En cuántos días hábiles llega el reembolso?"]) {
      expect((await first(query))?.citation.quote, query).toBe("El reembolso tarda de 5 a 7 días hábiles.");
    }
  });

  it("completes a question with the ones before", async () => {
    const context = ["¿Qué horario tienen los sábados?"];
    expect((await first("¿y los domingos?", { context }))?.citation.quote).toBe("Los domingos está cerrado.");
  });

  it("says that it does not know", async () => {
    for (const query of ["Do you sell insurance for boats?", "¿Quién ganó el mundial?", "???"]) expect(await base.search(tenantId, query), query).toEqual({ hits: [], answerable: false });
  });

  it("never leaves the collections that it was given", async () => {
    expect((await base.search(tenantId, "What is the code of the alarm?")).hits.map(({ citation }) => citation.title)).not.toContain("Team notes");
    expect((await first("What is the code of the alarm?", { collections: ["internal"] }))?.citation.title).toBe("Team notes");
    expect(await base.search(tenantId, "What is the code of the alarm?", { collections: [] })).toEqual({ hits: [], answerable: false });
  });

  it("rejects what makes no sense, and gives as many as asked", async () => {
    await expect(base.search(tenantId, " \u200b ")).rejects.toMatchObject({ code: "invalid_input" });
    for (const limit of [0, 21, 1.5]) await expect(base.search(tenantId, "price", { limit })).rejects.toMatchObject({ code: "invalid_input" });
    expect((await base.search(tenantId, "price of a kitchen job", { limit: 2 })).hits).toHaveLength(2);
  });

  it("scores go from 0 to 1 and are what decides", async () => {
    const { hits } = await base.search(tenantId, "price of a kitchen job", { limit: 20 });
    expect(hits.length).toBeGreaterThan(2);
    expect(hits.every(({ score }) => score >= 0.4 && score <= 1)).toBe(true);
  });
});

describe("two documents that say different things", () => {
  const OLD = "You can cancel your visit for free up to 12 hours before it starts.";
  const NEW = "You can cancel your visit for free up to 24 hours before it starts.";

  it("the most recent wins, and the other one is flagged", async () => {
    const tenantId = await t.newTenant();
    const { add, search } = t.open();
    const recent = await add(tenantId, "Policy", OLD);
    const leaflet = await add(tenantId, "Leaflet", OLD);
    expect((await search(tenantId, "Until when can I cancel for free?")).hits.every(({ contradictedBy }) => contradictedBy === undefined)).toBe(true);
    t.clock.advance(DAY);
    const { updatedAt } = await add(tenantId, "Policy", NEW);
    const { hits } = await search(tenantId, "Until when can I cancel for free?");
    expect(hits.map(({ citation, contradictedBy }) => [citation.title, contradictedBy])).toEqual([
      ["Policy", undefined],
      ["Leaflet", { documentId: recent.id, title: "Policy", updatedAt }],
    ]);
    expect(t.logs.some((line) => line.includes("Two documents say different things") && line.includes(leaflet.id))).toBe(true);
  });

  it("the order in which they were found does not matter", async () => {
    const tenantId = await t.newTenant();
    const { add, search } = t.open();
    await add(tenantId, "Leaflet", OLD);
    t.clock.advance(DAY);
    // Longer and about more things: it looks less like the question.
    await add(tenantId, "Policy", `Thank you for choosing us. We love what we do and it shows. Our team has worked in the city since 2011. ${NEW} We write to you the day before.`);
    const { hits } = await search(tenantId, "cancel your visit for free");
    expect(hits[0]?.citation).toMatchObject({ title: "Policy", quote: NEW });
    expect(hits[1]?.contradictedBy?.title).toBe("Policy");
    expect((await search(tenantId, "cancel your visit for free", { limit: 1 })).hits.map(({ citation }) => citation.title)).toEqual(["Policy"]);
  });

  it.each([
    ["Oven cleaning costs $30", "The oven cleaning costs $38", true],
    ["Code: BH-1 | Service: Oven cleaning | Price: $30", "Service: Oven cleaning | Price: $38", true],
    ["La garantía dura 90 días", "La garantía dura 60 días", true],
    ["We open at 8:00 am on Monday", "On Monday we open at 9:00 am", true],
    ["Oven cleaning costs $1,200", "Oven cleaning costs $1200.00", false],
    ["Oven cleaning costs $30", "Sofa cleaning costs $85", false],
    ["Oven cleaning costs $30", "Oven cleaning takes 2 hours", false],
    ["Code: BH-102 | Service: Cleaning, 3 bedrooms | Price: $150", "Code: BH-103 | Service: Cleaning, 4 bedrooms | Price: $185", false],
    ["Day: Monday | Hours: 8:00 to 18:00", "Day: Saturday | Hours: 9:00 to 14:00", false],
    ["We open every day", "We never open", false],
  ])("%s / %s: %s", (a, b, expected) => {
    expect([contradicts(claimOf(a), claimOf(b)), contradicts(claimOf(b), claimOf(a))]).toEqual([expected, expected]);
  });
});

describe("what is no longer there", () => {
  it("an expired document does not answer, not even a minute later", async () => {
    const tenantId = await t.newTenant();
    const { add, search } = t.open();
    const validUntil = new Date(t.clock.now().getTime() + DAY).toISOString();
    await add(tenantId, "Offer", "The oven cleaning costs $20 this week.", { validUntil });
    expect((await search(tenantId, "How much is the oven cleaning?")).answerable).toBe(true);
    t.clock.advance(DAY + 60_000);
    expect((await search(tenantId, "How much is the oven cleaning?")).answerable).toBe(false);
  });

  it("a document removed is gone from the search, also while it was being indexed", async () => {
    const tenantId = await t.newTenant();
    const { add, search, knowledge, embeddings, get, alerts } = t.open();
    const { id } = await add(tenantId, "Prices", "The oven cleaning costs $38.");
    await knowledge.remove(tenantId, id);
    await knowledge.remove(tenantId, id);
    expect(await search(tenantId, "How much is the oven cleaning?")).toEqual({ hits: [], answerable: false });
    embeddings.before = async (texts) => {
      if (!texts[0]?.startsWith("Second")) return;
      const [document] = (await t.storage.forTenant(tenantId, (store) => store.knowledge.list({}, { limit: 1 }))).items;
      await knowledge.remove(tenantId, document?.id ?? "");
    };
    await expect(add(tenantId, "Second", "The oven cleaning costs $39.")).rejects.toThrow("The document is not there");
    expect(await search(tenantId, "How much is the oven cleaning?")).toEqual({ hits: [], answerable: false });
    expect(await get(tenantId, id)).toBeNull();
    expect(alerts).toEqual([]);
  });
});

describe("the same document in two clients", () => {
  it("is of each one: changed, removed and paid apart", async () => {
    const [one, two] = [await t.newTenant(), await t.newTenant()];
    const { add, search, knowledge, embeddings } = t.open();
    const first = await add(one, "Prices", "The oven cleaning costs $38.");
    const second = await add(two, "Prices", "The oven cleaning costs $38.");
    expect(second.id).not.toBe(first.id);
    expect(embeddings.sent).toHaveLength(2);
    await add(one, "Prices", "The oven cleaning costs $50.");
    expect((await search(two, "How much is the oven cleaning?")).hits.map(({ citation }) => citation)).toEqual([
      { documentId: second.id, title: "Prices", locator: "part 1", quote: "The oven cleaning costs $38." },
    ]);
    await knowledge.remove(two, first.id);
    expect((await search(one, "How much is the oven cleaning?")).answerable).toBe(true);
    await knowledge.remove(two, second.id);
    expect((await search(two, "How much is the oven cleaning?")).answerable).toBe(false);
  });
});

describe("a search during a reindex", () => {
  it("answers with the whole previous version until the new one is complete", async () => {
    const tenantId = await t.newTenant();
    const { add, search, embeddings } = t.open();
    const version = (price: number): string => Array.from({ length: 70 }, (_, index) => `# Service ${index}\n\nThe service number ${index} costs $${price}.`).join("\n\n");
    await add(tenantId, "Prices", version(10));
    const seen = new Set<string>();
    const look = async () => {
      for (const { chunk } of (await search(tenantId, "How much is the service number 5?", { limit: 20 })).hits) seen.add(/\$\d+/.exec(chunk.text)?.[0] ?? "");
    };
    let batches = 0;
    embeddings.before = async (texts) => {
      if (texts.length === 1) return;
      batches++;
      await look();
    };
    await add(tenantId, "Prices", version(20));
    expect(batches).toBe(2);
    expect([...seen]).toEqual(["$10"]);
    seen.clear();
    await look();
    expect([...seen]).toEqual(["$20"]);
  });
});

describe("pieces of a search", () => {
  const tuning: SearchTuning = { unrelated: 0.6, related: 0.8, vectorWeight: 0.5, threshold: 0.4 };

  const match = (id: string, text: string, more: Partial<ChunkMatch> = {}): ChunkMatch => ({
    chunk: { id, documentId: id, documentVersion: 1, text, headingPath: "", locator: "part 1", position: 1 },
    title: id,
    updatedAt: "2026-01-01T00:00:00.000Z",
    similarity: 0.8,
    coverage: 1,
    ...more,
  });

  it("what both searches find goes before what only one puts first", () => {
    const ranked = toCandidates([match("vector", "", { vectorRank: 1 }), match("words", "", { wordRank: 1 }), match("both", "", { vectorRank: 5, wordRank: 4 })], []);
    expect(ranked.map(({ match: { title } }) => title)).toEqual(["both", "vector", "words"]);
  });

  it("a newer document corrects the old one although it is less alike, and only the last word counts", () => {
    const says = (hours: number): string => `You can cancel for free up to ${hours} hours before`;
    const matches = [
      match("old", says(12), { vectorRank: 1, updatedAt: "2025-01-01T00:00:00.000Z" }),
      match("newest", says(24), { vectorRank: 3, coverage: 0, similarity: 0.6, updatedAt: "2026-02-01T00:00:00.000Z" }),
      match("newer", says(18), { vectorRank: 2, updatedAt: "2026-01-01T00:00:00.000Z" }),
    ];
    const candidates = toCandidates(matches, [{ word: "cancel", weight: 1 }]);
    const { hits } = toResult(candidates, { tuning, limit: 5 });
    expect(hits.map(({ citation, contradictedBy }) => [citation.title, contradictedBy?.title])).toEqual([["newest", undefined], ["old", "newest"], ["newer", "newest"]]);
    // On its own, it is not good enough to answer.
    expect(toResult(toCandidates(matches.slice(1, 2), []), { tuning, limit: 5 })).toEqual({ hits: [], answerable: false });
  });

  it("the score has the same scale with a model whose texts all look alike", () => {
    expect(scoreOf({ similarity: 0.6, coverage: 0 }, tuning)).toBe(0);
    expect(scoreOf({ similarity: 0.7, coverage: 0.5 }, tuning)).toBeCloseTo(0.5);
    expect(scoreOf({ similarity: 0.95, coverage: 1 }, tuning)).toBe(1);
    expect(scoreOf({ similarity: -1, coverage: 0 }, tuning)).toBe(0);
  });

  it("the quote is the sentence that answers, never the question of a FAQ", () => {
    const words = [{ word: "sundays", weight: 1 }, { word: "open", weight: 1 }];
    expect(bestStatement("Do you open on Sundays?\nWe rest. On Sundays we open at 10. Call us.", words)).toBe("On Sundays we open at 10.");
    expect(bestStatement("When we cancel, you choose:\n- another day, or\n- your money.\n\nThanks.", [{ word: "money", weight: 1 }])).toBe("When we cancel, you choose: - another day, or - your money.");
    const long = quoteOf(`- ${"word ".repeat(100)}`);
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long.endsWith("word")).toBe(true);
  });
});
