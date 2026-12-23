import type { ModelProvider, TenantId } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { memoryBudget } from "../src/index.ts";
import { call, play, setup } from "./helpers.ts";

const slots = (day: string) => ({ calls: [call("find_slots", { day })] });

describe("limits", () => {
  it("steps: stops, speaks with dignity and offers a person", async () => {
    const { engine, input, model } = setup([slots("1"), slots("2"), slots("3")], { blueprint: { limits: { maxSteps: 2, maxToolCalls: 9, maxCostUsd: 1, timeoutMs: 1000 } } });
    const { result } = await play(engine.run(input("Hi")));
    expect(result).toMatchObject({ stop: "limit_reached", steps: 2, text: "I couldn't finish this on my own. Would you like to talk to a person?" });
    expect(model.requests).toHaveLength(2);
  });

  it("tool calls: the ones over the limit do not run", async () => {
    const { engine, input, ran } = setup([{ calls: ["1", "2", "3"].map((day) => call("find_slots", { day })) }], {
      blueprint: { limits: { maxSteps: 9, maxToolCalls: 2, maxCostUsd: 1, timeoutMs: 1000 } },
    });
    expect((await play(engine.run(input("Hi")))).result.stop).toBe("limit_reached");
    expect(ran).toHaveLength(2);
  });

  it("the same call without end: stops at the third", async () => {
    const { engine, input, ran, trace } = setup(Array(6).fill(slots("tuesday")));
    expect((await play(engine.run(input("Hi")))).result.stop).toBe("limit_reached");
    expect(ran).toHaveLength(2);
    expect(trace).toContainEqual(expect.objectContaining({ kind: "guard", name: "limit_repeated_call" }));
  });

  it("time: stops a model that does not answer", async () => {
    const { engine, input } = setup([{ hangs: "" }], { blueprint: { limits: { maxSteps: 9, maxToolCalls: 9, maxCostUsd: 1, timeoutMs: 20 } } });
    expect((await play(engine.run(input("Hi")))).result.stop).toBe("limit_reached");
  });

  it("cost: runs out halfway, and is checked before calling the model", async () => {
    const usage = { inputTokens: 1000, outputTokens: 900 };
    const { engine, input, model } = setup([{ ...slots("1"), usage }, { ...slots("2"), usage }, { text: "never" }], {
      blueprint: { limits: { maxSteps: 9, maxToolCalls: 9, maxCostUsd: 0.02, timeoutMs: 1000 } },
    });
    const { result } = await play(engine.run(input("Hi")));
    expect(result.stop).toBe("limit_reached");
    expect(result.costUsd).toBeCloseTo(0.02, 10);
    expect(model.requests).toHaveLength(2);
    // What was left for the second call was less, and its answer had to fit in it.
    const allowed = model.requests.map(({ maxOutputTokens }) => maxOutputTokens);
    expect(allowed[0]).toBe(1000);
    expect(allowed[1]).toBeLessThan(1000);
  });

  it("cost: does not even start with a limit that pays for nothing", async () => {
    const { engine, input, model } = setup([{ text: "Hi" }], { blueprint: { limits: { maxSteps: 9, maxToolCalls: 9, maxCostUsd: 0.0001, timeoutMs: 1000 } } });
    expect((await play(engine.run(input("Hi")))).result).toMatchObject({ stop: "limit_reached", costUsd: 0 });
    expect(model.requests).toHaveLength(0);
  });

  it("cost: uses the price of the model that answered, with its cached tokens", async () => {
    const usage = { inputTokens: 1_000, outputTokens: 0, cachedInputTokens: 1_000 };
    const { engine, input } = setup([{ text: "Hi", usage }]);
    expect((await play(engine.run(input("Hi")))).result.costUsd).toBeCloseTo(0.0001, 10);
  });

  it("cost: a model without a price is charged at the expected one, and somebody is told", async () => {
    const other: ModelProvider = {
      name: "other",
      stream: async function* () {
        yield { type: "text", delta: "Hi" };
        yield { type: "done", reason: "end", model: "new-model", usage: { inputTokens: 1000, outputTokens: 0, cachedInputTokens: 0 } };
      },
    };
    const { engine, input, logs } = setup([], { model: other });
    expect((await play(engine.run(input("Hi")))).result.costUsd).toBeCloseTo(0.001, 10);
    expect(logs.join()).toContain("Model without a price");
  });
});

describe("daily budget of the tenant", () => {
  const a = "a" as TenantId;

  it("reserves before calling and settles with the real cost", async () => {
    const log: string[] = [];
    const { engine, input } = setup([{ text: "Hi", usage: { inputTokens: 1000, outputTokens: 0 } }], {
      deps: {
        reserveBudget: async (tenant, usd) => {
          log.push(`${tenant} ${usd > 0.001 ? "reserved" : "too little"}`);
          return { settle: async (actual) => void log.push(`settled ${actual.toFixed(3)}`) };
        },
      },
    });
    await play(engine.run(input("Hi")));
    expect(log).toEqual(["bright-home reserved", "settled 0.001"]);
  });

  it("stops without calling the model when there is nothing left", async () => {
    const { engine, input, model } = setup([{ text: "Hi" }], { deps: { reserveBudget: async () => null } });
    expect((await play(engine.run(input("Hi")))).result.stop).toBe("limit_reached");
    expect(model.requests).toHaveLength(0);
  });

  it("does not let two runs spend the same dollar, and starts again the next day", async () => {
    const clock = new ManualClock("2026-01-05T23:00:00Z");
    const reserve = memoryBudget(1, clock);
    const [first, second] = await Promise.all([reserve(a, 0.6), reserve(a, 0.6)]);
    expect([first === null, second === null]).toEqual([false, true]);
    expect(await reserve("b" as TenantId, 0.6)).not.toBeNull();

    await first?.settle(0.1);
    await first?.settle(0.1);
    expect(await reserve(a, 0.8)).not.toBeNull();
    expect(await reserve(a, 0.2)).toBeNull();
    clock.advance(2 * 60 * 60_000);
    expect(await reserve(a, 0.9)).not.toBeNull();
  });
});
