import { AppError, type ModelProvider, type ModelRequest } from "@ai-agents/contracts";
import { HttpError, ManualClock } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { FallbackModel, MockModel, type ScriptedStep } from "../src/index.ts";
import { contractRequests, modelProviderContract, type CreateModel, type ModelScenario } from "../src/testing/index.ts";
import { play } from "./fixtures/play.ts";

const down: ScriptedStep = { fails: new AppError("unavailable", "Down") };
const fine: ScriptedStep = { text: "Yes, we can come on Tuesday." };

/** A provider that counts how many times it was asked. */
function scripted(...steps: ScriptedStep[]) {
  const model = MockModel.script(steps);
  return { model, asked: () => model.requests.length };
}

const steps: Record<ModelScenario, ScriptedStep> = {
  text: fine,
  tool_call: { calls: [{ name: "find_slots", input: { day: "tuesday" } }] },
  two_tool_calls: { calls: [{ name: "find_slots", input: { day: "tuesday" } }, { name: "find_slots", input: { day: "monday" } }] },
  structured: { text: '{"day":"tuesday"}' },
  cached: { text: "Yes.", usage: { inputTokens: 100, cachedInputTokens: 80 } },
  max_tokens: { text: "Yes, we", reason: "max_tokens" },
  refused: { reason: "refused" },
  cut: { cut: "Yes, we" },
  hangs: { hangs: "Yes, we" },
  rate_limited: { fails: new AppError("rate_limited", "Busy") },
  unavailable: down,
  unauthorized: { fails: new AppError("unauthorized", "Bad key") },
};

const create: CreateModel = (scenario) => new FallbackModel([MockModel.script(Array<ScriptedStep>(3).fill(steps[scenario]))]);

describe("FallbackModel", () => {
  it.each(modelProviderContract)("$name", ({ check }) => check(create));

  it("needs a provider", () => {
    expect(() => new FallbackModel([])).toThrow(AppError);
  });

  it("moves to the next provider when nothing was said", async () => {
    const first = scripted(down);
    const second = scripted(fine);
    const { text, done, error } = await play(new FallbackModel([first.model, second.model]));
    expect({ text, reason: done?.reason, error }).toEqual({ text: fine.text, reason: "end", error: undefined });
    expect([first.asked(), second.asked()]).toEqual([1, 1]);
  });

  it("does not move once something was said", async () => {
    const second = scripted(fine);
    const { text, error } = await play(new FallbackModel([scripted({ cut: "Yes, we" }).model, second.model]));
    expect(text).toBe("Yes, we");
    expect(error).toMatchObject({ code: "unavailable" });
    expect(second.asked()).toBe(0);
  });

  it("does not move when the caller stops", async () => {
    const second = scripted(fine);
    const controller = new AbortController();
    const model = new FallbackModel([scripted({ hangs: "" }).model, second.model]);
    const reading = (async () => {
      for await (const event of model.stream(contractRequests.text, controller.signal)) void event;
    })();
    controller.abort();
    await expect(reading).rejects.toMatchObject({ retryable: false });
    expect(second.asked()).toBe(0);
  });

  it("leaves a provider that keeps failing alone for a while, and tries it again after", async () => {
    const clock = new ManualClock("2026-07-20T15:00:00.000Z");
    const first = scripted(down, down, fine);
    const second = scripted(fine, fine, fine, fine);
    const model = new FallbackModel([first.model, second.model], { clock, cooldownMs: 30_000 });
    for (let turn = 0; turn < 3; turn++) await play(model);
    expect(first.asked()).toBe(2);
    clock.advance(30_000);
    await play(model);
    expect(first.asked()).toBe(3);
    expect(second.asked()).toBe(3);
  });

  it("respects the wait that the provider asked for, from the first failure", async () => {
    const clock = new ManualClock("2026-07-20T15:00:00.000Z");
    const busy: ScriptedStep = { fails: new AppError("rate_limited", "Busy", { cause: new HttpError(429, "Busy", { retryAfterMs: 90_000 }) }) };
    const first = scripted(busy, fine);
    const model = new FallbackModel([first.model, scripted(fine, fine, fine).model], { clock });
    await play(model);
    clock.advance(89_999);
    await play(model);
    expect(first.asked()).toBe(1);
    clock.advance(1);
    await play(model);
    expect(first.asked()).toBe(2);
  });

  it("does not blame a provider for a request that is wrong", async () => {
    const invalid: ScriptedStep = { fails: new AppError("invalid_input", "Too large") };
    const first = scripted(invalid, invalid, invalid);
    const model = new FallbackModel([first.model, scripted(fine, fine, fine).model]);
    for (let turn = 0; turn < 3; turn++) expect((await play(model)).error).toBeUndefined();
    expect(first.asked()).toBe(3);
  });

  it("gives the error that is worth trying again when all fail, and tries them all while all are left alone", async () => {
    const wrongKey: ScriptedStep = { fails: new AppError("unauthorized", "Bad key") };
    const first = scripted(down, down);
    const second = scripted(wrongKey, wrongKey);
    const model = new FallbackModel([first.model, second.model], { failuresToOpen: 1 });
    for (let turn = 0; turn < 2; turn++) expect((await play(model)).error).toMatchObject({ code: "unavailable", retryable: true });
    expect([first.asked(), second.asked()]).toEqual([2, 2]);
  });

  it("releases the provider when the reader leaves early", async () => {
    let released = false;
    const provider: ModelProvider = {
      name: "slow",
      async *stream(_request: ModelRequest) {
        try {
          yield { type: "text", delta: "Yes" };
          yield { type: "text", delta: ", we" };
        } finally {
          released = true;
        }
      },
    };
    for await (const event of new FallbackModel([provider]).stream(contractRequests.text, new AbortController().signal)) {
      void event;
      break;
    }
    expect(released).toBe(true);
  });
});
