/** What the review of queue 11 tried that the queue had not. */
import { AppError, type ModelRequest } from "@ai-agents/contracts";
import { costUsd } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { ClaudeModel, FallbackModel, MockModel, providerPrices } from "../src/index.ts";
import { contractRequests } from "../src/testing/index.ts";
import { message, STREAMING } from "./fixtures/claude.ts";
import { play } from "./fixtures/play.ts";
import { serve } from "./fixtures/serve.ts";

const request: ModelRequest = contractRequests.text;

describe("review of queue 11: models", () => {
  it("does not ask a second provider when the caller cancelled", async () => {
    const second = MockModel.script([{ text: "Yes." }]);
    const model = new FallbackModel([MockModel.script([{ text: "Yes." }]), second]);
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(async () => {
      for await (const _ of model.stream(request, cancelled.signal)) void _;
    }).rejects.toThrow(AppError);
    expect(second.requests).toHaveLength(0);
  });

  it("runs a Claude tool that has no arguments with an empty input", async () => {
    const fixture = { source: STREAMING, body: message({ blocks: [{ call: { id: "toolu_1", name: "confirm_action", json: [""] } }], stop: "tool_use" }) };
    const { calls } = await play(new ClaudeModel({ apiKey: "test-key", fetch: serve(fixture, { chunk: 7 }) }));
    expect(calls).toMatchObject([{ name: "confirm_action", input: {} }]);
  });

  // With `fallbacks: "default"` the API picks the model, among Claude 5.5 and earlier ones.
  it.each(["claude-opus-5-5", "claude-opus-5", "claude-opus-4-8", "claude-opus-4-7", "claude-sonnet-5-5", "claude-sonnet-5", "claude-sonnet-4-6"])("has a price for %s, which can answer instead of the one asked", (model) => {
    const price = providerPrices()[model];
    expect(price).toBeDefined();
    if (price !== undefined) expect(costUsd({ inputTokens: 1000, outputTokens: 100, cachedInputTokens: 500, cacheWriteTokens: 100 }, price)).toBeGreaterThan(0);
  });
});
