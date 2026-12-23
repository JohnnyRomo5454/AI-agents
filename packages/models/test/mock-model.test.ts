import { AppError, type ModelEvent, type ModelMessage, type ModelProvider, type ModelRequest } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { MockModel, type MockRules } from "../src/index.ts";

const user = (text: string): ModelMessage => ({ role: "user", parts: [{ type: "text", text }] });

const findSlots = { name: "find_slots", description: "Free slots", inputSchema: { type: "object" } };
const book = { name: "book", description: "Books", inputSchema: { type: "object" } };

const request = (messages: ModelMessage[], extra: Partial<ModelRequest> = {}): ModelRequest => ({
  system: "Test",
  messages,
  tools: [findSlots, book],
  maxOutputTokens: 500,
  tier: "smart",
  ...extra,
});

async function run(model: ModelProvider, input: ModelRequest) {
  const events: ModelEvent[] = [];
  for await (const event of model.stream(input, new AbortController().signal)) events.push(event);
  const done = events.at(-1);
  return {
    text: events.map((event) => (event.type === "text" ? event.delta : "")).join(""),
    calls: events.flatMap((event) => (event.type === "tool_call" ? [event.call] : [])),
    reason: done?.type === "done" ? done.reason : undefined,
    usage: done?.type === "done" ? done.usage : undefined,
  };
}

const called = (id: string, name: string, content: string, ok = true): ModelMessage[] => [
  { role: "assistant", text: "", toolCalls: [{ id, name, input: {} }] },
  { role: "tool", results: [{ callId: id, ok, content }] },
];

describe("MockModel.script", () => {
  it("plays one step per request and keeps a copy of each request", async () => {
    const model = MockModel.script([{ text: "One  \n two", calls: [{ name: "book", input: { a: 1 } }] }, { text: "Done" }]);
    const messages = [user("Hi")];
    const first = await run(model, request(messages));
    expect(first).toMatchObject({ text: "One  \n two", reason: "tool_calls", calls: [{ id: "call_1", name: "book", input: { a: 1 } }] });
    messages.push(user("More"));
    expect(await run(model, request(messages))).toMatchObject({ text: "Done", reason: "end" });
    expect(model.requests.map((item) => item.messages.length)).toEqual([1, 2]);
  });

  it("fails clearly when the code asks for more steps than the test expected", async () => {
    const model = MockModel.script([]);
    await expect(run(model, request([user("Hi")]))).rejects.toMatchObject({ code: "internal", message: /0 steps/ });
  });

  it("can fail after saying something", async () => {
    const error = new AppError("unavailable", "Down");
    const events: ModelEvent[] = [];
    const read = async () => {
      const model = MockModel.script([{ fails: error, after: "I am" }]);
      for await (const event of model.stream(request([user("Hi")]), new AbortController().signal)) events.push(event);
    };
    await expect(read()).rejects.toBe(error);
    expect(events).toHaveLength(2);
  });

  it("goes silent until the time runs out", async () => {
    const model = MockModel.script([{ hangs: "" }], { idleTimeoutMs: 5 });
    await expect(run(model, request([user("Hi")]))).rejects.toMatchObject({ code: "timeout" });
  });
});

describe("MockModel.rules", () => {
  const rules: MockRules = {
    intents: [
      {
        intent: "book",
        when: { en: ["book", "visit"], es: ["reservar", "visita"] },
        steps: [
          () => ({ tool: "find_slots", input: { service: "visit" } }),
          ({ results }) => {
            const [slot] = results[0]?.data as string[];
            return slot === undefined ? undefined : { tool: "book", input: { slot } };
          },
        ],
        answer: {
          en: ({ results }) => (results[1] === undefined ? "There are no free slots." : `Booked: ${String(results[1].data)}.`),
          es: ({ results }) => (results[1] === undefined ? "No hay horarios libres." : `Reservado: ${String(results[1].data)}.`),
        },
      },
      {
        intent: "cancel",
        when: { en: ["cancel my visit"], es: ["cancelar mi visita"] },
        answer: { en: () => "Cancel?", es: () => "¿Cancelar?" },
      },
    ],
    structured: { visit: () => ({ day: "tuesday" }) },
  };
  const model = MockModel.rules(rules);

  it("follows the steps, and each one uses the result of the previous one", async () => {
    const question = user("I want to book a visit");
    expect((await run(model, request([question]))).calls).toMatchObject([{ name: "find_slots" }]);

    const slots = called("a", "find_slots", '["Tue 15:00","Wed 9:00"]');
    expect((await run(model, request([question, ...slots]))).calls).toMatchObject([{ name: "book", input: { slot: "Tue 15:00" } }]);

    const booked = called("b", "book", "Tue 15:00, code B-1");
    expect((await run(model, request([question, ...slots, ...booked]))).text).toBe("Booked: Tue 15:00, code B-1.");
  });

  it("writes the answer from the results: other results, another answer", async () => {
    const answer = async (content: string) => (await run(model, request([user("book"), ...called("a", "find_slots", content)]))).text;
    expect(await answer("[]")).toBe("There are no free slots.");
    expect(await answer('["Mon"]')).toBe("");
  });

  it("lets a rule decide by what was said before, with every turn and what its tools returned", async () => {
    const seen: unknown[] = [];
    const contextual = MockModel.rules({
      choose: ({ said, turns }) => {
        seen.push(turns.map(({ said: heard, text, results }) => [heard, text, results.map(({ tool, input, data }) => [tool, input, data])]));
        return said === "Your name?" ? "name" : undefined;
      },
      intents: [{ intent: "name", when: { en: [], es: [] }, answer: { en: ({ text }) => `Hi, ${text}.`, es: ({ text }) => `Hola, ${text}.` } }, ...rules.intents],
    });
    const asked = [user("book"), ...called("a", "find_slots", '["Tue"]'), { role: "assistant" as const, text: "Your name?", toolCalls: [] }, user("Laura")];
    expect((await run(contextual, request(asked))).text).toBe("Hi, Laura.");
    expect(seen).toEqual([[["", "book", [["find_slots", expect.anything(), ["Tue"]]]], ["Your name?", "Laura", []]]]);
    expect((await run(contextual, request([user("book")]))).calls).toMatchObject([{ name: "find_slots" }]);
  });

  it("can speak before asking for a tool", async () => {
    const speaking = MockModel.rules({ intents: [{ ...rules.intents[0], intent: "book", when: { en: ["book"], es: [] }, steps: [() => ({ say: "One moment. ", tool: "find_slots", input: {} })], answer: { en: () => "", es: () => "" } }] });
    expect(await run(speaking, request([user("book")]))).toMatchObject({ text: "One moment. ", calls: [{ name: "find_slots" }] });
  });

  it("answers in the language of the person, and a short message does not change it", async () => {
    const none = called("a", "find_slots", "[]");
    expect((await run(model, request([user("Hola, quiero reservar una visita"), ...none]))).text).toBe("No hay horarios libres.");
    expect((await run(model, request([user("Hola, necesito ayuda con la casa"), user("visita"), ...none]))).text).toBe("No hay horarios libres.");
  });

  it("chooses the most specific intent, without caring about accents or case", async () => {
    expect((await run(model, request([user("CANCELAR mi visíta por favor")]))).text).toBe("¿Cancelar?");
  });

  it("starts again with each message, without reusing old results", async () => {
    const history = [user("book"), ...called("a", "find_slots", "[]"), user("book")];
    expect((await run(model, request(history))).calls).toMatchObject([{ name: "find_slots" }]);
  });

  it("says that it does not know, offers a person and never invents", async () => {
    expect((await run(model, request([user("Do you repair rockets?")]))).text).toMatch(/don't have that information.*person/);
    expect((await run(model, request([user("¿Hacen cohetes?")]))).text).toMatch(/No tengo esa información.*persona/);
    expect((await run(model, request([]))).text).toMatch(/don't have that information/);
  });

  it("does not use a tool that it was not given", async () => {
    const result = await run(model, request([user("book")], { tools: [] }));
    expect(result).toMatchObject({ calls: [], reason: "end" });
  });

  it("does not pretend that a failed tool worked", async () => {
    const failed = called("a", "find_slots", "Calendar is down", false);
    expect((await run(model, request([user("book"), ...failed]))).text).toMatch(/couldn't check/);
  });

  it("answers schemas it knows, and rejects the others", async () => {
    const outputSchema = { name: "visit", schema: {} };
    expect((await run(model, request([user("x")], { outputSchema }))).text).toBe('{"day":"tuesday"}');
    const other = request([user("x")], { outputSchema: { name: "invoice", schema: {} } });
    await expect(run(model, other)).rejects.toMatchObject({ code: "not_supported" });
  });

  it("respects the limit of tokens and says so", async () => {
    const result = await run(model, request([user("rockets")], { maxOutputTokens: 3 }));
    expect(result).toMatchObject({ reason: "max_tokens", usage: { outputTokens: 3 } });
    expect(result.text).toHaveLength(12);
  });

  it("is deterministic", async () => {
    const input = request([user("¿Puedo reservar una visita?")]);
    const [first, second] = [await run(MockModel.rules(rules), input), await run(MockModel.rules(rules), input)];
    expect(first).toEqual(second);
  });
});
