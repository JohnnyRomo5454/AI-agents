import { AppError, type ModelMessage } from "@ai-agents/contracts";
import { HttpError } from "@ai-agents/core";
import { describe, expect, it, vi } from "vitest";
import { call, handoffOf, kinds, play, setup } from "./helpers.ts";

describe("the loop", () => {
  it("answers without tools", async () => {
    const { engine, input, model } = setup([{ text: "We open at 9. See you!" }]);
    const { events, result, messages } = await play(engine.run(input("When do you open?")));
    expect(result).toMatchObject({ runId: "run_1", stop: "completed", text: "We open at 9. See you!", steps: 1 });
    expect(events.map((event) => (event.type === "text" ? event.delta : event.type))).toEqual(["We open at 9.", " See you!", "finished"]);
    expect(messages).toEqual([
      { role: "user", parts: [{ type: "text", text: "When do you open?" }] },
      { role: "assistant", text: "We open at 9. See you!", toolCalls: [] },
    ]);
    expect(model.requests[0]?.system).not.toContain("When do you open?");
  });

  it("runs a tool and gives its result to the model", async () => {
    const { engine, input, model, ran } = setup([{ text: "Let me look.", calls: [call("find_slots", { day: "tuesday" })] }, { text: "15:00 is free." }]);
    const { events, result } = await play(engine.run(input("Tuesday?")));
    expect(kinds(events)).toEqual(["tool_started:find_slots", "tool_finished:find_slots", "finished"]);
    expect(result.text).toBe("Let me look.\n\n15:00 is free.");
    expect(ran).toMatchObject([{ tool: "find_slots", input: { day: "tuesday" }, tenantId: "bright-home" }]);
    expect(model.requests[1]?.messages.at(-1)).toEqual({ role: "tool", results: [{ callId: "call_1", ok: true, content: '["15:00"]' }] });
  });

  it("waits as long as the provider asks before trying again", async () => {
    vi.useFakeTimers();
    try {
      const busy = new AppError("rate_limited", "Busy", { cause: new HttpError(429, "Busy", { retryAfterMs: 3000 }) });
      const { engine, input, model } = setup([{ fails: busy }, { text: "Here I am." }]);
      const played = play(engine.run(input("Hello")));
      await vi.advanceTimersByTimeAsync(2999);
      expect(model.requests).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect((await played).result.text).toBe("Here I am.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not keep a customer waiting when the provider asks for too long", async () => {
    const busy = new AppError("rate_limited", "Busy", { cause: new HttpError(429, "Busy", { retryAfterMs: 60_000 }) });
    const { engine, input, model } = setup([{ fails: busy }, { text: "Too late." }]);
    const { result } = await play(engine.run(input("Hello")));
    expect(model.requests).toHaveLength(1);
    expect(result.text).not.toContain("Too late.");
  });

  it("gives back the signature of a call with the call, as the provider asks", async () => {
    const signed = { ...call("find_slots", { day: "tuesday" }), signature: "opaque-from-the-provider" };
    const { engine, input, model } = setup([{ calls: [signed] }, { text: "15:00 is free." }]);
    await play(engine.run(input("Tuesday?")));
    expect(model.requests[1]?.messages.at(-2)).toEqual({ role: "assistant", text: "", toolCalls: [{ ...signed, id: "call_1" }] });
  });

  it("runs reads at the same time, and the rest one by one and in order", async () => {
    const log: string[] = [];
    const slow = (name: string, ms: number) => ({
      run: async () => {
        log.push(`${name} starts`);
        await new Promise((resolve) => setTimeout(resolve, ms));
        log.push(`${name} ends`);
        return name;
      },
    });
    const { engine, input, model } = setup(
      [
        {
          calls: [
            call("find_slots", { day: "a" }, "1"),
            call("search_docs", { query: "a" }, "2"),
            call("save_note", { text: "a" }, "3"),
            call("send_message", { text: "a" }, "4"),
          ],
        },
        { text: "Done" },
      ],
      { tools: { find_slots: slow("slots", 20), search_docs: slow("docs", 5), save_note: slow("note", 10), send_message: slow("message", 1) } },
    );
    await play(engine.run(input("Hi")));
    expect(log).toEqual([
      "slots starts",
      "docs starts",
      "docs ends",
      "slots ends",
      "note starts",
      "note ends",
      "message starts",
      "message ends",
    ]);
    const results = model.requests[1]?.messages.at(-1);
    expect(results?.role === "tool" && results.results.map(({ callId }) => callId)).toEqual(["1", "2", "3", "4"]);
  });

  it("lets the model correct a bad input once, and stops the second time", async () => {
    const good = setup([{ calls: [call("find_slots", {})] }, { calls: [call("find_slots", { day: "monday" })] }, { text: "15:00" }]);
    expect((await play(good.engine.run(good.input("Hi")))).result.stop).toBe("completed");
    expect(JSON.stringify(good.model.requests[1]?.messages.at(-1))).toContain("Invalid input");
    expect(good.ran).toHaveLength(1);

    const bad = setup([{ calls: [call("find_slots", {})] }, { calls: [call("find_slots", { day: 5 })] }]);
    const { events, result } = await play(bad.engine.run(bad.input("Hi")));
    expect(result.stop).toBe("handed_off");
    expect(handoffOf(events)?.reason).toBe("tool_failed");
    expect(bad.ran).toHaveLength(0);
  });

  it("counts two bad inputs of the same step as one mistake", async () => {
    const { engine, input } = setup([{ calls: [call("find_slots", {}), call("find_slots", {})] }, { text: "Which day?" }]);
    expect((await play(engine.run(input("Hi")))).result).toMatchObject({ stop: "completed", text: "Which day?" });
  });

  it("rejects a tool that the model invented, and writes it down", async () => {
    const { engine, input, model, trace, logs } = setup([{ calls: [call("delete_everything", { sure: true })] }, { text: "I can't do that." }]);
    const { result, events } = await play(engine.run(input("Delete everything")));
    expect(result.stop).toBe("completed");
    expect(kinds(events)).toEqual(["finished"]);
    expect(JSON.stringify(model.requests[1]?.messages.at(-1))).toContain("There is no tool called");
    expect(trace).toContainEqual(expect.objectContaining({ kind: "tool", name: "delete_everything", ok: false }));
    expect(logs.join()).toContain("delete_everything");
  });

  it("rejects a tool that exists and is not in the blueprint", async () => {
    const { engine, input, ran, model } = setup([{ calls: [call("send_message", { text: "x" })] }, { text: "I can't." }], { blueprint: { tools: ["find_slots"] } });
    await play(engine.run(input("Hi")));
    expect(ran).toHaveLength(0);
    expect(model.requests[0]?.tools?.map(({ name }) => name)).toEqual(["find_slots", "request_human"]);
  });

  it("goes on when a tool that reads fails, without showing the technical error to the model", async () => {
    const { engine, input, model, logs } = setup([{ calls: [call("find_slots", { day: "a" })] }, { text: "I can't check it now." }], {
      tools: { find_slots: { run: () => Promise.reject(new Error("db-7.internal refused")) } },
    });
    const { result, events } = await play(engine.run(input("Hi")));
    expect(result.stop).toBe("completed");
    expect(events).toContainEqual(expect.objectContaining({ type: "tool_finished", ok: false }));
    expect(JSON.stringify(model.requests[1]?.messages)).not.toContain("db-7");
    expect(logs.join()).toContain("db-7");
  });

  it("cuts a long result and tells the model", async () => {
    const { engine, input, model } = setup([{ calls: [call("find_slots", { day: "a" })] }, { text: "Ok" }], {
      tools: { find_slots: { run: async () => "x".repeat(500) } },
      deps: { options: { maxResultChars: 100 } },
    });
    await play(engine.run(input("Hi")));
    const content = JSON.stringify(model.requests[1]?.messages.at(-1));
    expect(content).toContain("first 100 of 500 characters");
    expect(content.length).toBeLessThan(400);
  });

  it("does not call a failure what ran and returned something that cannot be written", async () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    const { engine, input, model } = setup([{ calls: [call("send_message", { text: "a" })] }, { text: "Ok" }], {
      tools: { send_message: { run: async () => loop } },
    });
    await play(engine.run(input("Hi")));
    expect(model.requests[1]?.messages.at(-1)).toMatchObject({ results: [{ ok: true }] });
  });

  it("gives its own id to each call when the model repeats them", async () => {
    const history: ModelMessage[] = [
      { role: "user", parts: [{ type: "text", text: "Hi" }] },
      { role: "assistant", text: "", toolCalls: [{ id: "a", name: "find_slots", input: { day: "x" } }] },
      { role: "tool", results: [{ callId: "a", ok: true, content: "[]" }] },
    ];
    const { engine, input } = setup([{ calls: [call("find_slots", { day: "1" }, "a"), call("find_slots", { day: "2" }, "a"), call("find_slots", { day: "3" }, "")] }, { text: "Ok" }]);
    const { messages } = await play(engine.run(input("Hi", { history })));
    const results = messages.flatMap((message) => (message.role === "tool" ? message.results : []));
    expect(results.map(({ callId }) => callId)).toEqual(["a_2", "a_3", "call_3"]);
  });

  it("does not run a call that arrived in an answer cut by its length", async () => {
    const { engine, input, ran } = setup([{ text: "I will do it now", calls: [call("send_message", { text: "Lau" })], reason: "max_tokens" }]);
    const { result } = await play(engine.run(input("Hi")));
    expect(ran).toHaveLength(0);
    expect(result).toMatchObject({ stop: "completed", text: "I will do it\n\nThat was only part of the answer. Shall I continue?" });
  });

  it("always has something to say", async () => {
    const empty = setup([{ text: "" }]);
    expect((await play(empty.engine.run(empty.input("Hi")))).result.text).toContain("talk to a person?");
    const refused = setup([{ reason: "refused" }]);
    expect((await play(refused.engine.run(refused.input("Hola, ¿cómo estás?")))).result.text).toContain("hablar con una persona");
  });

  it("can be read only once", async () => {
    const { engine, input } = setup([{ text: "Hi" }]);
    const run = engine.run(input("Hi"));
    await play(run);
    await expect(play(run)).rejects.toThrow(AppError);
  });
});

describe("when the model fails", () => {
  const down = new AppError("unavailable", "Provider down");

  it("tries again if nothing was said yet", async () => {
    const { engine, input } = setup([{ fails: down }, { text: "Hello" }]);
    expect((await play(engine.run(input("Hi")))).result).toMatchObject({ stop: "completed", text: "Hello", steps: 1 });
  });

  it("does not repeat what the customer already read, and ends with dignity", async () => {
    const { engine, input, model, ran } = setup([{ cut: "Good question. The price is" }, { text: "never" }]);
    const { result, messages } = await play(engine.run(input("Hi")));
    expect(model.requests).toHaveLength(1);
    expect(ran).toHaveLength(0);
    expect(result.stop).toBe("failed");
    expect(result.text).toMatch(/^Good question\.\n\nI'm having a problem/);
    expect(result.text).not.toContain("Provider");
    expect(result.costUsd).toBeGreaterThan(0);
    expect(messages.at(-1)).toMatchObject({ role: "assistant" });
  });

  it("tries again when it was cut before the customer read anything", async () => {
    const { engine, input } = setup([{ cut: "The price is" }, { text: "It is $38." }]);
    expect((await play(engine.run(input("Hi")))).result).toMatchObject({ stop: "completed", text: "It is $38." });
  });

  it("does not insist with a bad key", async () => {
    const { engine, input, model } = setup([{ fails: new AppError("unauthorized", "Bad key") }]);
    expect((await play(engine.run(input("Hi")))).result.stop).toBe("failed");
    expect(model.requests).toHaveLength(1);
  });

  it("ends with `finished` even when the configuration is wrong", async () => {
    const { engine, input } = setup([], { blueprint: { tools: ["nope"] } });
    expect((await play(engine.run(input("Hi")))).result).toMatchObject({ stop: "failed", steps: 0 });
  });
});

describe("cancellation", () => {
  it("stops the model at once and says nothing more", async () => {
    const controller = new AbortController();
    const { engine, input } = setup([{ hangs: "Of course. Let me" }]);
    const { result } = await play(engine.run(input("Hi", { signal: controller.signal })), (event) => {
      if (event.type === "text") controller.abort();
    });
    expect(result).toMatchObject({ stop: "cancelled", text: "Of course." });
  });

  it("stops during a tool, tells the tool, and leaves a complete history", async () => {
    const controller = new AbortController();
    let toolSignal: AbortSignal | undefined;
    const { engine, input } = setup([{ calls: [call("find_slots", { day: "a" }), call("save_note", { text: "a" })] }], {
      tools: {
        find_slots: {
          run: (_, context) => {
            toolSignal = context.signal;
            controller.abort();
            return new Promise(() => {});
          },
        },
      },
    });
    const { result, messages } = await play(engine.run(input("Hi", { signal: controller.signal })));
    expect(result).toMatchObject({ stop: "cancelled", text: "" });
    expect(toolSignal?.aborted).toBe(true);
    expect(messages.at(-1)).toMatchObject({ role: "tool", results: [{ callId: "call_1", ok: false }, { callId: "call_2", ok: false }] });
  });

  it("does not start the next call of the same step", async () => {
    const controller = new AbortController();
    const { engine, input, approvals, ref } = setup([{ calls: [call("save_note", { text: "a" }), call("book_visit", { time: "15:00" })] }]);
    const { result } = await play(engine.run(input("Hi", { signal: controller.signal })), (event) => {
      if (event.type === "tool_finished") controller.abort();
    });
    expect(result.stop).toBe("cancelled");
    expect(await approvals.get(ref)).toBeNull();
  });

  it("does not start when it is already cancelled", async () => {
    const { engine, input, model } = setup([{ text: "Hi" }]);
    expect((await play(engine.run(input("Hi", { signal: AbortSignal.abort() })))).result.stop).toBe("cancelled");
    expect(model.requests).toHaveLength(0);
  });

  it("settles the budget when the reader leaves halfway", async () => {
    const settled: number[] = [];
    const { engine, input } = setup([{ text: "one two three" }], {
      deps: { reserveBudget: async () => ({ settle: async (usd) => void settled.push(usd) }) },
    });
    for await (const _ of engine.run(input("Hi"))) break;
    expect(settled).toHaveLength(1);
  });
});
