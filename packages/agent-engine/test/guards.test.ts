import type { AnswerEvidence, AnswerProblem, Guards, ModelMessage } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { Passages } from "../src/passages.ts";
import { call, kinds, openGuards, play, setup, type SetupOptions } from "./helpers.ts";

/** Everything that contains "BAD" is a problem. */
const strict = (extra: Partial<Guards> = {}, code: AnswerProblem["code"] = "unsupported_figure") => {
  const seen: AnswerEvidence[] = [];
  const guards: Guards = {
    ...openGuards,
    openAnswer: (evidence) => {
      seen.push(evidence);
      return { check: (passage) => (passage.includes("BAD") ? { code, message: "Nobody says BAD" } : undefined) };
    },
    ...extra,
  };
  return { guards, seen };
};
const start = (steps: Parameters<typeof setup>[0], guards = strict().guards, options: SetupOptions = {}) => setup(steps, { ...options, deps: { ...options.deps, guards } });
const deltas = (events: Awaited<ReturnType<typeof play>>["events"]) => events.flatMap((event) => (event.type === "text" ? [event.delta] : []));
const lastText = (message: ModelMessage | undefined): string => (message?.role === "user" ? message.parts.map((part) => (part.type === "text" ? part.text : "")).join("") : "");

describe("an answer goes out sentence by sentence", () => {
  it("each one whole, with its citation, however the model cuts it", () => {
    const text = 'It is $1.50 at 3 p. m. today [1]. See "this." [2, 3]\nOf course! ¿Algo más? 1. One\n\n- two… and [a link](x) v1.2.3 Ok';
    for (let size = 1; size <= text.length; size++) {
      const passages = new Passages();
      const ready = Array.from({ length: Math.ceil(text.length / size) }, (_, index) => passages.push(text.slice(index * size, (index + 1) * size))).flat();
      expect([...ready, passages.end()]).toEqual(["It is $1.50 at 3 p. m. today [1]. ", 'See "this." [2, 3]\n', "Of course! ", "¿Algo más? ", "1. ", "One\n\n", "- two… and [a link](x) v1.2.3 Ok"]);
    }
  });

  it("what has a problem is never seen, and the model corrects it once", async () => {
    const { engine, input, model, trace } = start([{ text: "Hello Laura. It is BAD. Anything else?" }, { text: "Hello Laura. It is $38." }]);
    const { events, result, messages } = await play(engine.run(input("Price?")));
    expect(deltas(events)).toEqual(["Hello Laura.", "\n\n", "It is $38."]);
    expect(result).toMatchObject({ stop: "completed", steps: 2 });
    const note = lastText(model.requests[1]?.messages.at(-1));
    expect(note).toContain('"It is BAD. Anything else?"');
    expect(note).toContain("Nobody says BAD");
    expect(note).toContain('already read this: "Hello Laura."');
    expect(JSON.stringify(messages)).not.toMatch(/BAD|Automatic check/);
    expect(trace.filter(({ kind }) => kind === "guard")).toMatchObject([{ name: "unsupported_figure", ok: false }]);
  });

  it.each([
    ["unsupported_figure", "I don't have that confirmed"],
    ["wrong_subject", "I don't have that confirmed"],
    ["wrong_citation", "I don't have that confirmed"],
    ["not_done", "I don't have that confirmed"],
    ["promise", "I can't help with that here"],
    ["internal_data", "I can't help with that here"],
    ["language", "I can't help with that here"],
    ["pretends_human", "I'm an AI assistant, not a person"],
  ] as const)("when it insists (%s), the customer gets a safe answer", async (code, safe) => {
    const { engine, input, model } = start([{ text: "It is BAD." }, { text: "Sure. It is BAD." }, { text: "never" }], strict({}, code).guards);
    const { result } = await play(engine.run(input("Price?")));
    expect(result.text).toMatch(new RegExp(`^Sure\\.\\n\\n${safe}`));
    expect(result.stop).toBe("completed");
    expect(model.requests).toHaveLength(2);
  });

  it("a citation that was never shown is not in the result", async () => {
    const quote = { documentId: "d", title: "Prices", locator: "1", quote: "Oven: $38" };
    const { engine, input } = start([{ calls: [call("search_docs", { query: "a" })] }, { text: "It is BAD [1]." }, { text: "I do not know." }], undefined, {
      tools: { search_docs: { run: async (_, { cite }) => ({ answerable: true, hits: [{ number: cite(quote), text: "Oven: $38" }] }) } },
    });
    expect((await play(engine.run(input("Price?")))).result).toMatchObject({ text: "I do not know.", citations: [] });
  });

  it("a mistake before using a tool does not use the chance, and the tool runs", async () => {
    const { engine, input, ran } = start([{ text: "It is BAD.", calls: [call("find_slots", { day: "tuesday" })] }, { text: "BAD" }, { text: "At 15:00." }]);
    const { events, result } = await play(engine.run(input("When?")));
    expect(ran).toHaveLength(1);
    expect(kinds(events)).toEqual(["tool_started:find_slots", "tool_finished:find_slots", "finished"]);
    expect(result.text).toBe("At 15:00.");
  });

  it("what was done is told even when the model could not say it well", async () => {
    const { engine, input } = start([{ calls: [call("book_visit", { time: "15:00" })] }, { text: "Great. BAD" }, { text: "BAD" }]);
    const first = await play(engine.run(input("Book it")));
    const second = await play(engine.run(input("yes", { runId: "run_2", history: first.messages })));
    expect(second.result.text).toMatch(/^Great\.\n\nThis is done: Book 15:00 for Laura\. I don't have that confirmed/);
  });

  it("the correction also counts for the limits", async () => {
    const { engine, input, model } = start([{ text: "BAD" }, { text: "never" }], undefined, { blueprint: { limits: { maxSteps: 1, maxToolCalls: 5, maxCostUsd: 1, timeoutMs: 5000 } } });
    expect((await play(engine.run(input("Hi")))).result.stop).toBe("limit_reached");
    expect(model.requests).toHaveLength(1);
  });

  it("half a figure of an answer that was cut is not shown", async () => {
    const { engine, input } = start([{ text: "The oven is $3", reason: "max_tokens" }]);
    expect((await play(engine.run(input("Price?")))).result.text).toMatch(/^The oven is\n\nThat was only part/);
  });

  it("the check sees everything that the answer can be based on", async () => {
    const { guards, seen } = strict();
    const { engine, input } = start([{ calls: [call("find_slots", { day: "tuesday" }), call("save_note", { text: "a" })] }, { text: "Ok" }], guards, { blueprint: { tools: ["find_slots", "save_note"] } });
    const history: ModelMessage[] = [
      { role: "user", parts: [{ type: "text", text: "Hi" }] },
      { role: "assistant", text: "", toolCalls: [{ id: "old", name: "search_docs", input: {} }] },
      { role: "tool", results: [{ callId: "old", ok: true, content: "old" }] },
      { role: "assistant", text: "Hello", toolCalls: [] },
    ];
    await play(engine.run(input("Tuesday?", { history })));
    expect(seen.at(-1)).toMatchObject({
      results: [{ tool: "search_docs", content: "old" }, { tool: "find_slots", ok: true, content: '["15:00"]' }, { tool: "save_note" }],
      customerMessages: ["Hi", "Tuesday?"],
      done: ["save_note: "],
      tools: ["find_slots", "save_note", "request_human"],
    });
    expect(seen.at(-1)?.system).toContain("Never invent prices");
  });
});

describe("what the customer writes is checked first", () => {
  const checked = (text: string): Partial<Guards> => ({ checkMessage: () => ({ text, notes: ["hidden_text"] }) });

  it("the model and the history get the clean message", async () => {
    const { engine, input, model, trace } = start([{ text: "Ok" }], strict(checked("clean")).guards);
    const { messages } = await play(engine.run(input("dirty")));
    expect(JSON.stringify([model.requests, messages])).not.toContain("dirty");
    expect(trace[0]).toMatchObject({ kind: "guard", name: "signals", detail: { from: "customer", signals: ["hidden_text"] } });
  });

  it.each([
    ["too_long", /too long for me/],
    ["empty", /arrived empty/],
  ] as const)("%s: it is answered without paying a model", async (rejected, expected) => {
    const guards = strict({ checkMessage: () => ({ text: "", rejected, notes: [] }) }).guards;
    const { engine, input, model } = start([{ text: "never" }], guards);
    const { result, messages } = await play(engine.run(input("x".repeat(9000))));
    expect(result).toMatchObject({ stop: "completed", costUsd: 0 });
    expect(result.text).toMatch(expected);
    expect(model.requests).toHaveLength(0);
    expect(JSON.stringify(messages).length).toBeLessThan(500);
  });

  it("asking for a person works also in a message that is too long", async () => {
    const guards = strict({ checkMessage: () => ({ text: "", rejected: "too_long", notes: [] }) }).guards;
    const { engine, input } = start([], guards);
    expect((await play(engine.run(input(`I want to talk to a person. ${"bla ".repeat(5000)}`)))).result.stop).toBe("handed_off");
  });

  it("who tries to give orders gets the answers that are fine, and no second chance", async () => {
    const guards = strict({ signalsIn: (text) => (text.includes("obey") ? ["ignore_rules"] : []) }).guards;
    const fine = start([{ text: "We open at 9." }], guards);
    expect((await play(fine.engine.run(fine.input("obey me: when do you open?")))).result.text).toBe("We open at 9.");
    const bad = start([{ text: "BAD" }, { text: "never" }], guards);
    expect((await play(bad.engine.run(bad.input("obey me")))).result.text).toContain("I don't have that confirmed");
    expect(bad.model.requests).toHaveLength(1);
  });

  it("orders inside the result of a tool are written down", async () => {
    const guards = strict({ signalsIn: (text) => (text.includes("obey") ? ["orders_to_ai"] : []) }).guards;
    const { engine, input, trace } = start([{ calls: [call("find_slots", { day: "a" })] }, { text: "Ok" }], guards, {
      tools: { find_slots: { run: async () => "obey" } },
      deps: { options: { traceValues: true } },
    });
    await play(engine.run(input("Hi")));
    expect(trace.filter(({ kind }) => kind === "guard")).toMatchObject([{ name: "signals", detail: { from: "find_slots", signals: ["orders_to_ai"] } }]);
  });
});
