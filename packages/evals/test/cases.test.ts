import { describe, expect, it } from "vitest";
import { readCases } from "../src/index.ts";

const read = (text: string, more: { name: string; text: string }[] = []) => readCases([{ name: "prices.yaml", text }, ...more], { agent: "support", tools: ["search", "refund"] });
const GOOD = `- id: oven
  language: en
  tags: [answer]
  turns:
    - customer: How much is it?
      expect:
        - { type: contains, anyOf: [$38] }
`;

describe("a case that is well written", () => {
  it("does not need to repeat the agent of its folder", () => {
    expect(read(GOOD)).toEqual([{ id: "oven", agent: "support", language: "en", tags: ["answer"], turns: [{ customer: "How much is it?", expect: [{ type: "contains", anyOf: ["$38"] }] }] }]);
  });
});

describe("a case that is badly written says where and why", () => {
  const mistake = (text: string, more: { name: string; text: string }[] = []): string => {
    try {
      read(text, more);
    } catch (error) {
      return (error as Error).message;
    }
    return "no mistake";
  };

  it.each([
    ["an expectation that does not exist", GOOD.replace("type: contains", "type: containz"), 'prices.yaml:7  case "oven", turns[1].expect[1].type needs a "type" that is one of: contains, not_contains, cites'],
    ["a field that does not exist", GOOD.replace("  tags:", "  tag: x\n  tags:"), 'prices.yaml:1  case "oven" does not know "tag"'],
    ["a field that is missing", GOOD.replace("  language: en\n", ""), 'prices.yaml:1  case "oven", language is missing'],
    ["a language that nobody speaks", GOOD.replace("language: en", "language: fr"), 'prices.yaml:2  case "oven", language must be one of: en, es'],
    ["a tag with a typo", GOOD.replace("[answer]", "[answers]"), 'prices.yaml:3  case "oven", tags[1] must be one of: answer, unknown'],
    ["an id with spaces", GOOD.replace("id: oven", "id: The oven"), "use lowercase words joined by hyphens"],
    ["one word instead of a list", GOOD.replace("[$38]", "$38"), "turns[1].expect[1].anyOf"],
    ["an empty list of words", GOOD.replace("[$38]", "[]"), "turns[1].expect[1].anyOf"],
    ["a tool with a typo", GOOD.replace("{ type: contains, anyOf: [$38] }", "{ type: never_calls, tool: refunds }"), 'prices.yaml:7  case "oven", turns[1].expect[1].tool is "refunds", and the agent does not have it. It has: search, refund'],
    ["nothing to check", GOOD.replace(/expect:[\s\S]*/, "expect: []\n"), "check nothing: add at least one expectation"],
    ["the same id twice", GOOD + GOOD, 'prices.yaml:8  case "oven", id is also in prices.yaml'],
    ["another agent", GOOD.replace("- id: oven", "- id: oven\n  agent: phone"), 'is "phone", and these are the cases of "support"'],
    ["a list that is not a list", "id: oven", 'must be a list of cases, each one starting with "- id:"'],
    ["an empty file", "", "must be a list of cases"],
    ["a text instead of a case", "- hello", "prices.yaml:1"],
    ["broken YAML", "- id: [oven\n  language: en", "is not valid YAML"],
  ])("%s", (_, text, expected) => {
    expect(mistake(text)).toContain(expected);
  });

  it("all the mistakes of all the files come together", () => {
    const message = mistake(GOOD.replace("language: en", "language: fr").replace("[answer]", "[]"), [{ name: "other.yaml", text: GOOD.replace("oven", "Oven") }]);
    expect(message).toMatch(/^The cases have 3 mistakes:/);
    expect(message).toContain("other.yaml:1");
  });
});
