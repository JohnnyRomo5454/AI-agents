import { AppError, type EmbeddingProvider, type ModelEvent, type ModelProvider, type ModelRequest } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { MockEmbeddings, MockModel, type ScriptedStep } from "../src/index.ts";
import {
  embeddingProviderContract,
  modelProviderContract,
  type CreateModel,
  type ModelScenario,
} from "../src/testing/index.ts";

const text = "Yes, we can come on Tuesday.";
const findSlots = { name: "find_slots", input: { day: "tuesday" } };

const steps: Record<ModelScenario, ScriptedStep> = {
  text: { text },
  tool_call: { calls: [findSlots] },
  two_tool_calls: { calls: [findSlots, { name: "find_slots", input: { day: "monday" } }] },
  structured: { text: '{"day":"tuesday"}' },
  cached: { text, usage: { inputTokens: 100, cachedInputTokens: 80 } },
  max_tokens: { text: "Yes, we", reason: "max_tokens" },
  refused: { reason: "refused" },
  cut: { cut: "Yes, we" },
  hangs: { hangs: "Yes, we" },
  rate_limited: { fails: new AppError("rate_limited", "Too many requests") },
  unavailable: { fails: new AppError("unavailable", "Down") },
  unauthorized: { fails: new AppError("unauthorized", "Bad key") },
};

const createScripted: CreateModel = (scenario) => MockModel.script(Array<ScriptedStep>(3).fill(steps[scenario]));

describe("MockModel", () => {
  it.each(modelProviderContract)("$name", ({ check }) => check(createScripted));
});

describe("MockEmbeddings", () => {
  it.each(embeddingProviderContract)("$name", ({ check }) => check(() => new MockEmbeddings()));
});

/** A contract that accepts everything proves nothing: these providers are wrong on purpose. */
describe("the contract catches", () => {
  const breaks = async (name: RegExp, create: CreateModel): Promise<void> => {
    const found = modelProviderContract.filter((item) => name.test(item.name));
    expect(found).toHaveLength(1);
    for (const { check } of found) await expect(check(create)).rejects.toThrow();
  };

  /** Changes what the good provider sends. */
  const altered =
    (change: (events: AsyncIterable<ModelEvent>) => AsyncIterable<ModelEvent>): CreateModel =>
    async (scenario) => {
      const good = await createScripted(scenario);
      return { name: "bad", stream: (request: ModelRequest, signal: AbortSignal) => change(good.stream(request, signal)) } satisfies ModelProvider;
    };

  it("a cut that looks like a normal end", () =>
    breaks(
      /cut halfway/,
      altered(async function* (events) {
        try {
          yield* events;
        } catch {
          return;
        }
      }),
    ));

  it("an error that is not AppError", () =>
    breaks(
      /too many requests/,
      altered(async function* (events) {
        try {
          yield* events;
        } catch {
          throw new Error("429");
        }
      }),
    ));

  it("arguments that nobody parsed", () =>
    breaks(
      /parsed arguments/,
      altered(async function* (events) {
        for await (const event of events) {
          yield event.type === "tool_call" ? { ...event, call: { ...event.call, input: JSON.stringify(event.call.input) } } : event;
        }
      }),
    ));

  it("cached tokens reported apart from the input", () =>
    breaks(
      /cached tokens/,
      altered(async function* (events) {
        for await (const event of events) {
          yield event.type === "done" ? { ...event, usage: { ...event.usage, inputTokens: 20 } } : event;
        }
      }),
    ));

  it("a model that ignores the signal", () =>
    breaks(/middle of a silence/, async (scenario) => {
      const good = await createScripted(scenario);
      return { name: "bad", stream: (request) => good.stream(request, new AbortController().signal) };
    }));

  it("embeddings in another order", async () => {
    const good = new MockEmbeddings();
    const bad: EmbeddingProvider = {
      name: "bad",
      model: "bad",
      dimensions: good.dimensions,
      embed: async (texts, purpose) => {
        const { vectors, inputTokens } = await good.embed(texts, purpose);
        return { vectors: vectors.reverse(), inputTokens };
      },
    };
    const order = embeddingProviderContract.find(({ name }) => name.includes("order"));
    await expect(order?.check(() => bad)).rejects.toThrow("another text");
  });
});
