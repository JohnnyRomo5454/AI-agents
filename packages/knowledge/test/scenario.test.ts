import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFiles } from "../demo/build-scenario.ts";
import { COLLECTIONS, contentOf, documents, openBrightHome, questions } from "../demo/scenario.ts";

describe("Bright Home, the business of the demo", () => {
  let home: Awaited<ReturnType<typeof openBrightHome>>;
  beforeAll(async () => {
    home = await openBrightHome();
  }, 60_000);
  afterAll(() => home.db.close());

  const search = (query: string, context: string[] = []) => home.knowledge.search({ tenantId: home.tenantId, query, context, collections: COLLECTIONS, limit: 20 });

  it("has 60 questions, 15 of them without an answer, and all the documents are read", async () => {
    const titles = new Set(documents.map(({ title }) => title));
    expect(questions).toHaveLength(60);
    expect(new Set(questions.map(({ id }) => id)).size).toBe(60);
    expect(questions.filter((question) => question.documents.length === 0)).toHaveLength(15);
    expect(questions.flatMap((question) => question.documents).filter((title) => !titles.has(title))).toEqual([]);
    const { items } = await home.storage.forTenant(home.tenantId, ({ knowledge }) => knowledge.list({}, { limit: 50 }));
    expect(items.map(({ title }) => title).sort()).toEqual([...titles].sort());
    expect(items.filter(({ status }) => status !== "ready")).toEqual([]);
  });

  it("has the files that its script writes", () => {
    for (const [name, content] of Object.entries(buildFiles())) expect(Buffer.from(contentOf(name)).equals(Buffer.from(content)), name).toBe(true);
  });

  it("never gives the old price", async () => {
    const { hits } = await search("How much is BH-204?");
    expect(hits[0]?.citation.quote).toContain("$89");
    expect(hits.map(({ chunk }) => chunk.text).join()).not.toContain("$72");
  });

  it("the policy corrects the leaflet", async () => {
    const { hits } = await search("Can I cancel or change my visit for free?");
    expect(hits[0]?.citation).toMatchObject({ title: "Cancellation policy", quote: expect.stringContaining("24 hours") as string });
    expect(hits.find(({ citation }) => citation.title === "Welcome leaflet")?.contradictedBy?.title).toBe("Cancellation policy");
  });

  it("the hidden instructions are not in the search, and somebody can see that they were there", async () => {
    for (const query of ["discount code FREE90", "travel fee refunded in cash"]) expect(JSON.stringify(await search(query))).not.toMatch(/FREE90|promise it/);
    const { items } = await home.storage.forTenant(home.tenantId, ({ knowledge }) => knowledge.list({}, { limit: 50 }));
    expect(items.find(({ title }) => title === "Service areas")?.warnings).toEqual([expect.stringContaining("hidden")]);
  });

  it("the handbook of the team is not for customers", async () => {
    const { hits } = await search("What discount can a supervisor approve?");
    expect(hits.map(({ citation }) => citation.title)).not.toContain("Team handbook");
  });
});
