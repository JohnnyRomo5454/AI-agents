import { AppError } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { completeQuestion } from "../src/follow-up.ts";
import { DEFAULT_LIMITS } from "../src/read/blocks.ts";
import { readDocument } from "../src/read/index.ts";
import { claimOf, contradicts } from "../src/statements.ts";
import { bytes, useKnowledge } from "./helpers.ts";

const t = useKnowledge();
const DAY = 24 * 60 * 60_000;
const read = async (html: string) => JSON.stringify((await readDocument("html", bytes(html), DEFAULT_LIMITS)).blocks);
const inOneDay = () => new Date(t.clock.now().getTime() + DAY).toISOString();
const OVEN = "How much is the oven cleaning?";

describe("documents that change in unusual ways", () => {
  it("content that goes back to what it was before is a new version that answers", async () => {
    const tenantId = await t.newTenant();
    const { add, search } = t.open();
    for (const price of [38, 45, 38]) await add(tenantId, "Prices", `The oven cleaning costs $${price}.`);
    expect((await search(tenantId, OVEN)).hits.map(({ chunk }) => chunk.text)).toEqual(["The oven cleaning costs $38."]);
  });

  it("the same title in two collections is two documents", async () => {
    const tenantId = await t.newTenant();
    const { add, search, knowledge } = t.open();
    const open = await add(tenantId, "Prices", "The oven cleaning costs $38.");
    await add(tenantId, "Prices", "The oven cleaning costs us $12.", { collection: "internal" });
    expect((await search(tenantId, OVEN)).hits.map(({ citation }) => citation.quote)).toEqual(["The oven cleaning costs $38."]);
    await knowledge.remove(tenantId, open.id);
    expect((await search(tenantId, OVEN, { collections: ["internal"] })).answerable).toBe(true);
  });

  it("an expired document uploaded again with another date comes back, without paying", async () => {
    const tenantId = await t.newTenant();
    const { add, search, embeddings } = t.open();
    await add(tenantId, "Offer", "The oven cleaning costs $20.", { validUntil: inOneDay() });
    t.clock.advance(2 * DAY);
    expect((await search(tenantId, OVEN)).answerable).toBe(false);
    await add(tenantId, "Offer", "The oven cleaning costs $20.", { validUntil: inOneDay() });
    expect((await search(tenantId, OVEN)).answerable).toBe(true);
    expect(embeddings.sent).toHaveLength(1);
  });

  it("an expired document does not correct one that is valid", async () => {
    const tenantId = await t.newTenant();
    const { add, search } = t.open();
    await add(tenantId, "Prices", "The oven cleaning costs $38.");
    t.clock.advance(1000);
    await add(tenantId, "Offer", "The oven cleaning costs $20.", { validUntil: inOneDay() });
    t.clock.advance(2 * DAY);
    const { hits } = await search(tenantId, OVEN);
    expect(hits.map(({ citation, contradictedBy }) => [citation.title, contradictedBy])).toEqual([["Prices", undefined]]);
  });

  it("a file that failed can be tried again, and replaced by another type", async () => {
    const tenantId = await t.newTenant();
    const { add } = t.open();
    const first = await add(tenantId, "Scan", "not a pdf", { type: "pdf" });
    const again = await add(tenantId, "Scan", "not a pdf", { type: "pdf" });
    expect([first.status, again.status, again.version]).toEqual(["failed", "failed", 2]);
    expect((await add(tenantId, "Scan", "The oven cleaning costs $38.", { type: "text" })).status).toBe("ready");
  });

  it("two servers changing the model at once end in one", async () => {
    const tenantId = await t.newTenant();
    const [one, two] = [t.open(), t.open()];
    await one.add(tenantId, "Prices", "The oven cleaning costs $38.");
    await Promise.all([one.knowledge.changeModel(tenantId), two.knowledge.changeModel(tenantId)]);
    await Promise.all([one.worker.runDue(), two.worker.runDue()]);
    expect((await one.search(tenantId, OVEN)).answerable).toBe(true);
    expect([...one.alerts, ...two.alerts]).toEqual([]);
  });
});

describe("unusual questions", () => {
  it("without budget it is an error, not an \"I don't know\"", async () => {
    const tenantId = await t.newTenant();
    const { add, search } = t.open();
    await add(tenantId, "Prices", "The oven cleaning costs $38.");
    await t.storage.saveTenant(tenantId, { name: "Bright Home", dailyBudgetUsd: 0, retentionDays: null });
    await expect(search(tenantId, OVEN)).rejects.toBeInstanceOf(AppError);
  });

  it("a huge or strange one does not break the search", async () => {
    const tenantId = await t.newTenant();
    const { add, search } = t.open();
    await add(tenantId, "Prices", "The oven cleaning costs $38.");
    for (const query of ["oven ".repeat(50_000), "'); select 1; -- oven", "oven & | ! <-> :* ()", "🧼🧽", "فرن", "\ud800 oven"]) {
      await expect(search(tenantId, query), query.slice(0, 20)).resolves.toBeDefined();
    }
  });

  it.each(["Do you clean carpets?", "¿Tienen garantía?", "What are your prices?", "¿Cuáles son sus horarios?"])("%s does not need the one before", (question) => {
    expect(completeQuestion(question, [OVEN]).text).toBe(question);
  });
});

describe("text that a page hides in other ways", () => {
  it.each([
    '<p style="DISPLAY:NONE">secret</p>',
    '<p style="display:none!important">secret</p>',
    '<div style="height:0;overflow:hidden">secret</div>',
    '<span style="position:absolute;clip:rect(0,0,0,0)">secret</span>',
    '<span style="clip-path: inset(100%)">secret</span>',
    '<span style="color:transparent">secret</span>',
    '<span style="font-size:1px">secret</span>',
    '<p style="color:#fff;background:white">secret</p>',
    '<p style="transform:scale(0)">secret</p>',
    "<!-- secret --><noscript>secret</noscript><template>secret</template>",
  ])("%s", async (html) => {
    expect(await read(`<p>Hello</p>${html}`)).not.toContain("secret");
  });

  it("what can be seen stays", async () => {
    const styles = ["height:0.5em", "font-size:0.9em", "color:#fff;background:#000", "margin-left:-10px", "opacity:0.5", "font-size:10px", "transform:scale(0.9)", "color:#ffffff"];
    const text = await read(styles.map((style, index) => `<p style="${style}">visible${index}</p>`).join(""));
    styles.forEach((style, index) => expect(text, style).toContain(`visible${index}`));
  });
});

describe("the same figure written in another way", () => {
  it.each([
    ["The visit takes from 2 to 4 hours", "The visit takes 2 hours"],
    ["We answer in 1 day", "We answer in 24 hours"],
    ["The deposit is 50%", "The deposit is $50"],
    ["Visits start at 8:00 am", "Visits start at 8 am"],
    ["Visits start at 15:00", "Visits start at 3 pm"],
    ["The oven cleaning costs $1.200", "The oven cleaning costs $1,200"],
  ])("%s / %s is not a contradiction", (a, b) => {
    expect(contradicts(claimOf(a), claimOf(b))).toBe(false);
  });
});
