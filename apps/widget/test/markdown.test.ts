import { describe, expect, it } from "vitest";
import { readMarkdown, safeHref, type Inline } from "../src/markdown.ts";

/** Everything that a reader would see, and where each link goes. */
const flat = (parts: readonly Inline[]): string =>
  parts.map((part) => ("children" in part ? (part.type === "link" ? `<${flat(part.children)}|${part.href}>` : `{${part.type} ${flat(part.children)}}`) : part.type === "cite" ? `#${part.number}` : part.type === "code" ? `{code ${part.text}}` : part.text)).join("");
const inline = (text: string): string => readMarkdown(text).flatMap((block) => (block.type === "paragraph" || block.type === "heading" ? block.lines.map(flat) : [])).join("\n");

describe("links", () => {
  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " javascript:alert(1)",
    "java\nscript:alert(1)",
    "java\tscript:alert(1)",
    "\u0001javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "blob:https://bright-home.test/1",
    "//other.test",
    "/relative",
    "https://bank.test@other.test/",
    "https://user:password@other.test/",
  ])("%j is never a link", (address) => {
    expect(safeHref(address)).toBeUndefined();
    expect(JSON.stringify(readMarkdown(`[Press here](${address})`))).not.toContain('"href"');
  });

  it("keeps the words of a link that is not safe", () => {
    expect(inline("See [our prices](javascript:alert(1)) today")).toBe("See our prices today");
  });

  it.each([
    ["[Prices](https://bright-home.test/prices)", "<Prices|https://bright-home.test/prices>"],
    ["Write to [us](mailto:hello@bright-home.test).", "Write to <us|mailto:hello@bright-home.test>."],
    ["Call [555-0100](tel:555-0100)", "Call <555-0100|tel:555-0100>"],
    ["See https://bright-home.test/a_b_c, and call.", "See <https://bright-home.test/a_b_c|https://bright-home.test/a_b_c>, and call."],
    ["(https://bright-home.test)", "(<https://bright-home.test|https://bright-home.test/>)"],
    ["[Page](https://bright-home.test/a_(b))", "<Page|https://bright-home.test/a_(b)>"],
    // An image would tell another server who is reading.
    ["![Photo](https://other.test/pixel.png)", "<Photo|https://other.test/pixel.png>"],
  ])("%s", (text, expected) => {
    expect(inline(text)).toBe(expected);
  });
});

describe("text", () => {
  it.each(["<script>alert(1)</script>", '<img src=x onerror="alert(1)">', "<b>bold</b> &amp; &lt;", "5 < 6 && 7 > 2"])("%s stays as it was written", (text) => {
    expect(readMarkdown(text)).toEqual([{ type: "paragraph", lines: [[{ type: "text", text }]] }]);
  });

  it.each([
    ["**Deep cleaning**: $210 [1].", "{strong Deep cleaning}: $210 #1."],
    ["*about* 4 hours", "{em about} 4 hours"],
    ["**a *b* c**", "{strong a {em b} c}"],
    ["2 * 3 * 4 and 2*3*4", "2 * 3 * 4 and 2*3*4"],
    ["**not closed", "**not closed"],
    ["Use `npm **run**`", "Use {code npm **run**}"],
    ["[12] and [1](https://bright-home.test)", "#12 and <1|https://bright-home.test/>"],
    ["snake_case_name", "snake_case_name"],
    ["one\ntwo", "one\ntwo"],
    ["# Prices #", "Prices"],
  ])("%s", (text, expected) => {
    expect(inline(text)).toBe(expected);
  });

  it("reads lists, also with empty lines between their items", () => {
    expect(readMarkdown("We need:\n- water\n\n- **light**\n\n3. three\n4. four\n\nThe end")).toEqual([
      { type: "paragraph", lines: [[{ type: "text", text: "We need:" }]] },
      { type: "list", ordered: false, start: 1, items: [[{ type: "text", text: "water" }], [{ type: "strong", children: [{ type: "text", text: "light" }] }]] },
      { type: "list", ordered: true, start: 3, items: [[{ type: "text", text: "three" }], [{ type: "text", text: "four" }]] },
      { type: "paragraph", lines: [[{ type: "text", text: "The end" }]] },
    ]);
  });

  it("does not read anything inside code, also when it is not closed yet", () => {
    expect(readMarkdown("```js\n[x](https://a.test)\n**y**")).toEqual([{ type: "code", text: "[x](https://a.test)\n**y**" }]);
  });

  it("reads nothing from nothing", () => {
    expect(readMarkdown("")).toEqual([]);
    expect(readMarkdown("\n \r\n")).toEqual([]);
  });
});

it.each([
  ["stars", "**a ".repeat(8000)],
  ["closed stars", "**a** *b* ".repeat(4000)],
  ["brackets", "[".repeat(20_000)],
  ["links that never close", "[a](https://a.test/(".repeat(2000)],
  ["parentheses", `[a](${"(a)".repeat(8000)}`],
  ["code marks", "`".repeat(20_001)],
  ["one long word", "a".repeat(100_000)],
])("a text made to block the page does not: %s", (_, text) => {
  const start = performance.now();
  readMarkdown(text);
  expect(performance.now() - start).toBeLessThan(1500);
});
