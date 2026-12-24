/** What the page says and where it leads, checked against the repository. The browser checks are in page.browser.test.ts. */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { samples } from "@ai-agents/document-reader/testing";
import { CONTENT } from "../src/content.ts";
import { renderPage } from "../src/page.ts";

const repository = (path: string): string => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const read = (path: string): string => readFileSync(repository(path), "utf8");

describe.each(["en", "es"] as const)("the page in %s", (language) => {
  const html = renderPage(language, [], {});
  const links = [...html.matchAll(/href="([^"]+)"/g)].map(([, link = ""]) => link);

  it("leads only to files of this repository that exist, to titles of the page and to the two projects", () => {
    const broken = links.filter((link) => {
      const own = /^https:\/\/github\.com\/JohnnyRomo5454\/AI-agents(?:\/blob\/main\/(.+))?$/.exec(link);
      if (own !== null) return own[1] !== undefined && !existsSync(repository(own[1]));
      if (link.startsWith("#") && link.length > 1) return !html.includes(`id="${link.slice(1)}"`);
      return !/^(?:https:\/\/github\.com\/JohnnyRomo5454\/AI-automation$|https:\/\/johnnyromo5454\.github\.io\/AI-automation\/(?:#es)?$|https:\/\/johnnyromo5454\.github\.io\/AI-agents\/(?:es\/)?$|data:|\.\.\/(?:assets\/.+)?$|es\/$|assets\/)/.test(link);
    });
    expect(broken).toEqual([]);
    expect(links.length).toBeGreaterThan(8);
  });

  it("gives the numbers that the repository has", () => {
    const attacks = ["en", "es"].reduce((total, one) => total + (read(`packages/evals/attacks/${one}.yaml`).match(/^- id:/gm)?.length ?? 0), 0);
    // That none of them is approved with something wrong is what `npm run documents:score` fails on, in CI.
    const documents = samples().reduce((total, sample) => total + sample.expected.length, 0);
    const customers = /(\d+) customers open the chat/.exec(read("docs/load.md"))?.[1];
    expect(CONTENT[language].trust.numbers.map(({ value }) => value)).toEqual([String(attacks), "0", customers]);
    expect(documents).toBe(40);
    expect(CONTENT[language].trust.numbers[1]?.label).toContain(String(documents));
  });
});
