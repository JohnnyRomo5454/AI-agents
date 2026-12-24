import type { TenantId } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { asksForPerson } from "../src/index.ts";
import { call, handoffOf, play, setup } from "./helpers.ts";

/** Cases that the review of the engine found untested. */

const said = (text: string) => ({ role: "user" as const, parts: [{ type: "text" as const, text }] });
const book = call("book_visit", { time: "15:00" });

describe("the summary of a long history", () => {
  const history = [said("a".repeat(50))];

  it("uses the one made by code when the custom one fails", async () => {
    const summarize = () => Promise.reject(new Error("no summary"));
    const { engine, input, model } = setup([{ text: "Hi" }], { deps: { options: { maxHistoryChars: 5, summarize } } });
    const { result } = await play(engine.run(input("Hi", { history })));
    expect(result).toMatchObject({ stop: "completed", text: "Hi" });
    expect(JSON.stringify(model.requests[0]?.messages)).toContain("Customer: aaa");
  });

  it("does not keep the run waiting when the custom one never ends", async () => {
    const summarize = () => new Promise<string>(() => undefined);
    const limits = { maxSteps: 6, maxToolCalls: 10, maxCostUsd: 1, timeoutMs: 30 };
    const { engine, input } = setup([], { blueprint: { limits }, deps: { options: { maxHistoryChars: 5, summarize } } });
    expect((await play(engine.run(input("Hi", { history })))).result.stop).toBe("limit_reached");
  });
});

describe("the name of a tool that does not exist", () => {
  it("is cut and cleaned before it reaches the history, the trace and the log", async () => {
    const { engine, input, trace, logs } = setup([{ calls: [call(`no such.${"x".repeat(100_000)}`, {})] }, { text: "Ok" }]);
    const { messages } = await play(engine.run(input("Hi")));
    expect(JSON.stringify([messages, trace, logs]).length).toBeLessThan(10_000);
    const names = messages.flatMap((message) => (message.role === "assistant" ? message.toolCalls.map(({ name }) => name) : []));
    expect(names).toEqual([expect.stringMatching(/^no_such_x{56}$/)]);
  });
});

describe("asking for a person in Spanish", () => {
  it.each([
    "¿Me pueden comunicar con una persona?",
    "me puedes transferir con un asesor",
    "¿Me pasas con alguien?",
    "me comunica con el gerente por favor",
  ])("understands %s", (text) => expect(asksForPerson(text)).toBe(true));

  it.each(["¿Me pueden comunicar con el área de pagos?", "me pasan el precio", "me pasas a otra fecha"])("does not take %s for it", (text) =>
    expect(asksForPerson(text)).toBe(false),
  );
});

describe("two tenants", () => {
  it("do not share approvals or actions, even with the same ids", async () => {
    const { engine, input, agent, ran } = setup([{ calls: [book] }, { text: "Hello" }, { text: "Booked" }]);
    const first = await play(engine.run(input("Book")));
    const other = { ...agent, tenantId: "other" as TenantId };
    const second = await play(engine.run(input("yes", { runId: "run_2", blueprint: other })));
    expect([ran.length, second.result.text]).toEqual([0, "Hello"]);
    await play(engine.run(input("yes", { runId: "run_2", history: first.messages })));
    expect(ran).toMatchObject([{ tool: "book_visit", tenantId: "bright-home" }]);
  });
});

describe("the same request processed twice at the same time", () => {
  it("acts once", async () => {
    const send = { calls: [call("send_message", { text: "Hello" })] };
    const { engine, input, ran } = setup([send, send, { text: "Ok" }, { text: "Ok" }]);
    await Promise.all([play(engine.run(input("Hi"))), play(engine.run(input("Hi")))]);
    expect(ran).toHaveLength(1);
  });
});

describe("a process that died while an action was running", () => {
  it("tells the person what to check, also when the customer only asks for a person", async () => {
    const { engine, input } = setup([]);
    const cut = { role: "assistant" as const, text: "", toolCalls: [{ id: "1", name: "send_message", input: { text: "a" } }] };
    const { events } = await play(engine.run(input("A person please", { history: [said("Hi"), cut] })));
    expect(handoffOf(events)?.summary).toContain("check whether");
  });
});
