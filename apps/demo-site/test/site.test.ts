import { loadScenario } from "@ai-agents/knowledge/testing";
import { describe, expect, it } from "vitest";
import { AREAS, HOUSE, PRICES } from "../demo/content.ts";
import { page, snippet } from "../demo/page.ts";

const { contentOf } = loadScenario("bright-home");
const read = (file: string): string => new TextDecoder().decode(contentOf(file));
const chat = { server: "https://chat.test", key: "wk.a.b" };

describe("the website says the same as the documents that the agent reads", () => {
  const listed = new Map(read("lista-de-precios-2026.csv").split("\n").map((line) => line.trim().split(";")).map(([code, , price]) => [code, price]));

  it.each([...PRICES.flatMap(({ prices }) => prices.map(({ code, usd }) => [code, usd] as const)), ...Object.entries(HOUSE).map(([code, { usd }]) => [code, usd] as const)])("%s costs $%i", (code, usd) => {
    expect(listed.get(code)).toMatch(new RegExp(`^\\$${usd}\\b`));
  });

  it("in the travel fees", () => {
    const areas = read("horarios-y-zonas.md");
    for (const { name, fee, days } of AREAS) expect(areas).toMatch(new RegExp(`\\| ${name}[^|]*\\| ${fee === 0 ? "Sin cargo" : `\\$${fee}`} \\| ${days.es} \\|`));
  });
});

it.each(["en", "es"] as const)("the page in %s has the chat in one line, and says that the company is invented", (language) => {
  const html = page(language, chat);
  expect(html).toContain(`<html lang="${language}">`);
  expect(html).toContain(snippet(chat, language));
  expect(html).toMatch(/invented company|empresa inventada/);
  // The policy of the page forbids both.
  expect(html).not.toMatch(/ style=| on\w+=/);
});
