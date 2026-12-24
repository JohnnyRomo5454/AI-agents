/** The page searches in memory and the server in Postgres. Both must find the same, or the page would show another product. */
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { BRIGHT_HOME } from "@ai-agents/support/bright-home";
import { supportSuite } from "@ai-agents/support/suite";
import { openBrightHome } from "@ai-agents/support/testing";
import { openAgent } from "../src/agent.ts";
import { collectData } from "../src/collect.ts";
import { memorySearch } from "../src/memory-search.ts";

const questions = JSON.parse(readFileSync(new URL("../../../scenarios/bright-home/questions.json", import.meta.url), "utf8")) as { id: string; question: string }[];

const data = await collectData();
const real = await openBrightHome();
afterAll(() => real.close());

describe("the search of the page", () => {
  it("has only the documents that customers may read", () => {
    expect(new Set(data.chunks.map(({ title }) => title))).not.toContain("Team handbook");
    expect(JSON.stringify(data)).not.toMatch(/key safe/i);
  });

  it("finds what the database finds, for the questions of the scenario", async () => {
    const page = await memorySearch(data);
    const different: string[] = [];
    for (const { id, question } of questions) {
      const request = { tenantId: BRIGHT_HOME, query: question, collections: ["public"] };
      const [a, b] = await Promise.all([page.search(request), real.knowledge.search(request)]);
      const top = ({ answerable, hits }: typeof a): string => `${answerable} ${hits[0]?.citation.title ?? ""} · ${hits[0]?.citation.locator ?? ""}`;
      if (top(a) !== top(b)) different.push(`${id} ${question}\n  page: ${top(a)}\n  real: ${top(b)}`);
    }
    expect(different).toEqual([]);
  });

  it("and so the chat of the page answers every conversation of the evals as the agent with the database does", async () => {
    const { cases } = await supportSuite();
    const search = await memorySearch(data);
    const different: string[] = [];
    for (const { id, language, turns } of cases) {
      const [page, server] = await Promise.all([openAgent(search, language), openAgent(real.knowledge, language)]);
      for (const turn of turns) {
        if (!("customer" in turn)) continue;
        const [a, b] = [await page.say(turn.customer), await server.say(turn.customer)];
        // The number of a source depends on how many fragments were read before. Its document and place may not.
        const said = ({ text, citations, handoff }: typeof a): string =>
          `${text} ${citations.map(({ title, locator }) => `(${title} · ${locator})`).join("")}${handoff ? " → a person" : ""}`;
        if (said(a) !== said(b)) different.push(`${id}: ${turn.customer}\n  page: ${said(a)}\n  real: ${said(b)}`);
      }
    }
    expect(cases.length).toBeGreaterThan(20);
    expect(different).toEqual([]);
  }, 120_000);
});
