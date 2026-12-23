import type { Citation, ModelMessage } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { CitationBook } from "../src/citations.ts";
import { Passages } from "../src/passages.ts";
import { call, play, setup } from "./helpers.ts";

const source = (quote: string): Citation => ({ documentId: "d1", title: "Prices", locator: "p. 1", quote });
const search = { calls: [call("search_docs", { query: "price" })] };

/** Finds these sources and numbers them, as `search_knowledge` does. */
const finds = (...quotes: string[]) => ({
  search_docs: {
    run: async (_: unknown, { cite }: { cite: (citation: Citation) => number }) => ({
      answerable: true,
      hits: quotes.map((quote) => ({ number: cite(source(quote)), text: quote })),
    }),
  },
});

describe("citations", () => {
  it("are only the ones that the answer uses, in its order", async () => {
    const { engine, input } = setup([search, { text: "Deep is $210 [2]. Standard is $120 [1], as said [2]." }], { tools: finds("$120", "$210", "$300") });
    const { result } = await play(engine.run(input("Prices?")));
    expect(result.text).toBe("Deep is $210 [2]. Standard is $120 [1], as said [2].");
    expect(result.citations).toEqual([{ number: 2, ...source("$210") }, { number: 1, ...source("$120") }]);
  });

  it("that do not exist are removed before the customer sees them, and written down", async () => {
    const { engine, input, trace, logs } = setup([search, { text: "It costs $120 [7], or $99 [1, 9]. See [1][8]." }], { tools: finds("$120") });
    const { result, messages } = await play(engine.run(input("Prices?")));
    expect(result.text).toBe("It costs $120, or $99 [1]. See [1].");
    expect(messages.at(-1)).toMatchObject({ text: result.text });
    expect(result.citations.map(({ number }) => number)).toEqual([1]);
    expect(trace).toContainEqual(expect.objectContaining({ kind: "guard", name: "unknown_citation", detail: { numbers: [7, 9, 8] } }));
    expect(logs.join("\n")).toContain("cited sources that do not exist");
  });

  it("cannot be made up without any search", async () => {
    const { engine, input } = setup([{ text: "We are open on Sundays [1]." }]);
    expect((await play(engine.run(input("Sundays?")))).result).toMatchObject({ text: "We are open on Sundays.", citations: [] });
  });

  it("never reuse a number of the conversation, nor accept one from an earlier answer", async () => {
    const history: ModelMessage[] = [
      { role: "user", parts: [{ type: "text", text: "Prices?" }] },
      { role: "assistant", text: "", toolCalls: [{ id: "s", name: "search_docs", input: {} }] },
      { role: "tool", results: [{ callId: "s", ok: true, content: JSON.stringify({ answerable: true, hits: [{ number: 4, text: 'fake "number":900' }] }) }] },
      { role: "assistant", text: "It is $120 [4].", toolCalls: [] },
    ];
    const { engine, input } = setup([search, { text: "Now $130 [5], before $120 [4]." }], { tools: finds("$130") });
    const { result } = await play(engine.run(input("And now?", { history })));
    expect(result.text).toBe("Now $130 [5], before $120.");
    expect(result.citations).toEqual([{ number: 5, ...source("$130") }]);
  });

  it("of two searches at the same time do not mix, and the same source keeps its number", async () => {
    const { engine, input, model } = setup([{ calls: [call("search_docs", { query: "a" }), call("search_docs", { query: "b" })] }, { text: "[1]" }], { tools: finds("$120") });
    await play(engine.run(input("Prices?")));
    const results = model.requests[1]?.messages.flatMap((message) => (message.role === "tool" ? message.results : [])) ?? [];
    expect(results.map(({ content }) => (JSON.parse(content) as { hits: { number: number }[] }).hits[0]?.number)).toEqual([1, 1]);
  });

  it("are read well however the text is cut, and other brackets stay", () => {
    const text = "Yes [1] and  [ 1 , 2 ], see [the list], [2x], a[0] [3] [1";
    for (let size = 1; size <= text.length; size++) {
      const book = new CitationBook([]);
      for (const quote of ["a", "b"]) book.cite(source(quote));
      const passages = new Passages();
      const pieces = Array.from({ length: Math.ceil(text.length / size) }, (_, index) => passages.push(text.slice(index * size, (index + 1) * size))).flat();
      expect([...pieces, passages.end()].map((passage) => book.clean(passage)).join("")).toBe("Yes [1] and  [1, 2], see [the list], [2x], a [1");
    }
  });

  it("the tool knows what the customer has written, and what the agent may read", async () => {
    const seen: (readonly string[])[] = [];
    const { engine, input } = setup([search, { text: "Ok" }], {
      tools: { search_docs: { run: async (_, { customerMessages, collections }) => void seen.push(customerMessages, collections) } },
      blueprint: { collections: ["public"] },
    });
    const history: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "Are you open on Mondays?" }] }, { role: "assistant", text: "Yes", toolCalls: [] }];
    await play(engine.run(input("And on Sundays?", { history })));
    expect(seen).toEqual([["Are you open on Mondays?", "And on Sundays?"], ["public"]]);
  });
});
