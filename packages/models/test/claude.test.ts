import { AppError, type ModelEvent, type ModelProvider, type ModelRequest } from "@ai-agents/contracts";
import { ManualClock, requestedWait } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { ClaudeModel, providerPrices, type ClaudeOptions } from "../src/index.ts";
import { contractRequests, modelProviderContract, type CreateModel } from "../src/testing/index.ts";
import { claudeScenarios, failure, fallbackMidway, message, streamError, STREAMING } from "./fixtures/claude.ts";
import { serve, type Fixture, type Sent } from "./fixtures/serve.ts";

const claude = (fixtures: Fixture | Fixture[], options: Partial<ClaudeOptions> & { chunk?: number; sent?: Sent[] } = {}): ClaudeModel => {
  const { chunk, sent, ...rest } = options;
  const served = { ...(chunk === undefined ? {} : { chunk }), ...(sent === undefined ? {} : { sent }) };
  return new ClaudeModel({ apiKey: "test-key", fetch: serve(fixtures, served), ...rest });
};

async function play(model: ModelProvider, request: ModelRequest = contractRequests.text) {
  const events: ModelEvent[] = [];
  let error: unknown;
  try {
    for await (const event of model.stream(request, new AbortController().signal)) events.push(event);
  } catch (caught) {
    error = caught;
  }
  const text = events.map((event) => (event.type === "text" ? event.delta : "")).join("");
  const calls = events.flatMap((event) => (event.type === "tool_call" ? [event.call] : []));
  const done = events.find((event) => event.type === "done");
  return { events, text, calls, done, error };
}

const create: CreateModel = (scenario) => claude(claudeScenarios[scenario]);

describe("ClaudeModel", () => {
  it.each(modelProviderContract)("$name", ({ check }) => check(create));

  it("says where every recording comes from", () => {
    for (const { source } of [...Object.values(claudeScenarios), fallbackMidway]) expect(source).toMatch(/https:\/\/|\[VERIFICAR\]/);
  });

  it("puts together arguments cut into many pieces, with accents and emojis cut in half", async () => {
    const json = JSON.stringify({ name: "José Peña", note: "Limpieza mañana 😀👍" });
    const fixture = { source: STREAMING, body: message({ blocks: [{ call: { id: "toolu_1", name: "book", json: [...json] } }], stop: "tool_use" }) };
    for (const chunk of [1, 2, 3, 5]) {
      const { calls, error } = await play(claude(fixture, { chunk }), contractRequests.tools);
      expect(error).toBeUndefined();
      expect(calls).toEqual([{ id: "toolu_1", name: "book", input: { name: "José Peña", note: "Limpieza mañana 😀👍" } }]);
    }
  });

  it("gives arguments that are not JSON as they came, for the engine to refuse", async () => {
    const fixture = { source: STREAMING, body: message({ blocks: [{ call: { id: "toolu_1", name: "book", json: ['{"day": "tue'] } }], stop: "tool_use" }) };
    expect((await play(claude(fixture))).calls[0]?.input).toBe('{"day": "tue');
  });

  it("runs no call of an answer that was cut or refused", async () => {
    for (const stop of ["max_tokens", "refusal"]) {
      const fixture = { source: STREAMING, body: message({ blocks: [{ call: { id: "toolu_1", name: "book", json: ['{"day":'] } }], stop }) };
      expect((await play(claude(fixture))).calls).toEqual([]);
    }
  });

  it("discards an answer that could not follow the schema, and runs nothing of it", async () => {
    const fixture = { source: STREAMING, body: message({ blocks: [{ call: { id: "toolu_1", name: "book", json: ["{}"] } }], stop: "schema_enforcement_failed" }) };
    const { calls, done, error } = await play(claude(fixture));
    expect({ calls, done }).toEqual({ calls: [], done: undefined });
    expect(error).toMatchObject({ code: "unavailable", retryable: true });
  });

  it("counts what was read from and written to the cache inside the input", async () => {
    const { done } = await play(claude(claudeScenarios.cached));
    expect(done?.usage).toEqual({ inputTokens: 110, outputTokens: 12, cachedInputTokens: 80, cacheWriteTokens: 10 });
  });

  it.each([
    [{ "retry-after": "7" }, 7000],
    [{ "retry-after-ms": "250", "retry-after": "1" }, 250],
    [{}, undefined],
  ])("keeps the wait that a 429 asks for: %o", async (headers, wait) => {
    const { error } = await play(claude(failure(429, "rate_limit_error", headers)));
    expect(error).toMatchObject({ code: "rate_limited", retryable: true });
    expect(requestedWait(error)).toBe(wait);
  });

  it("reads a wait given as a date against its own clock", async () => {
    const clock = new ManualClock("2026-07-20T15:00:00.000Z");
    const { error } = await play(claude(failure(529, "overloaded_error", { "retry-after": "Mon, 20 Jul 2026 15:00:30 GMT" }), { clock }));
    expect(error).toMatchObject({ code: "unavailable", retryable: true });
    expect(requestedWait(error)).toBe(30_000);
  });

  it.each([
    ["overloaded_error", "unavailable"],
    ["rate_limit_error", "rate_limited"],
    ["invalid_request_error", "invalid_input"],
  ])("translates an error that arrives in the middle of an answer: %s", async (type, code) => {
    const { text, error } = await play(claude(streamError(type)));
    expect(text).toBe("Yes, we");
    expect(error).toMatchObject({ code });
  });

  it("fails when the answer is empty and never ends", async () => {
    const { events, error } = await play(claude({ source: STREAMING, body: "" }));
    expect(events).toEqual([]);
    expect(error).toMatchObject({ code: "unavailable", retryable: true });
  });

  it("ends well an answer with nothing in it", async () => {
    const { done, text } = await play(claude({ source: STREAMING, body: message({}) }));
    expect({ text, reason: done?.reason }).toEqual({ text: "", reason: "end" });
  });

  it("never repeats what the provider wrote about the request", async () => {
    const { error } = await play(claude(failure(400, "invalid_request_error")));
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).message).toBe("Claude answered HTTP 400 (invalid_request_error)");
  });

  it("keeps the text of the declined model, drops its calls, and counts both attempts for the one that answered", async () => {
    const { text, calls, done } = await play(claude(fallbackMidway));
    expect(text).toBe("Start with a safe answer.");
    expect(calls).toEqual([]);
    expect(done).toMatchObject({ reason: "end", model: "claude-opus-4-8", usage: { inputTokens: 900, outputTokens: 30 } });
  });

  it("has a price for every model that can answer", () => {
    const prices = providerPrices();
    for (const model of ["claude-opus-5-6", "claude-haiku-5-5", "claude-opus-5-5", "claude-opus-5", "claude-opus-4-8"]) expect(prices).toHaveProperty([model]);
  });
});

describe("the request to Claude", () => {
  const sentBy = async (request: ModelRequest): Promise<Sent> => {
    const sent: Sent[] = [];
    await play(claude(claudeScenarios.text, { sent }), request);
    const [only, ...more] = sent;
    expect(more).toEqual([]);
    return only as Sent;
  };

  it("uses the model of the tier, caches the instructions and asks for the fallback only where it exists", async () => {
    const smart = await sentBy({ ...contractRequests.tools, maxOutputTokens: 321 });
    expect(smart.url).toBe("https://api.anthropic.com/v1/messages");
    // The SDK sends the key this way, and no second credential picked up from the machine.
    expect(smart.headers.get("authorization")).toBe("Bearer test-key");
    expect(smart.headers.get("x-api-key")).toBeNull();
    expect(smart.headers.get("anthropic-version")).not.toBeNull();
    expect(smart.headers.get("anthropic-beta")).toBe("server-side-fallback-2026-07-01");
    expect(smart.body).toMatchObject({
      model: "claude-opus-5-6",
      max_tokens: 321,
      stream: true,
      fallbacks: "default",
      output_config: { effort: "low" },
      system: [{ type: "text", text: contractRequests.text.system, cache_control: { type: "ephemeral" } }],
      tools: [{ name: "find_slots", eager_input_streaming: true, input_schema: { type: "object", required: ["day"] } }],
    });
    expect(smart.body).not.toHaveProperty("thinking");

    const fast = await sentBy({ ...contractRequests.text, tier: "fast" });
    expect(fast.body).toMatchObject({ model: "claude-haiku-5-5", thinking: { type: "disabled" } });
    expect(fast.body).not.toHaveProperty("fallbacks");
    expect(fast.headers.get("anthropic-beta")).toBeNull();
  });

  it("closes every object of the schema and moves refused limits to the description", async () => {
    const schema = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      required: ["minimum", "rows"],
      properties: {
        minimum: { type: "integer", minimum: 1, description: "Least visits." },
        rows: { type: "array", maxItems: 3, items: { type: "object", properties: { day: { type: "string", maxLength: 10 } } } },
        either: { oneOf: [{ type: "string" }, { type: "null" }] },
      },
    };
    const { body } = await sentBy({ ...contractRequests.text, outputSchema: { name: "visits", schema } });
    expect((body as { output_config: unknown }).output_config).toEqual({
      effort: "low",
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["minimum", "rows"],
          properties: {
            minimum: { type: "integer", description: "Least visits. (minimum: 1)" },
            rows: {
              type: "array",
              description: "(maxItems: 3)",
              items: { type: "object", additionalProperties: false, properties: { day: { type: "string", maxLength: 10 } } },
            },
            either: { anyOf: [{ type: "string" }, { type: "null" }] },
          },
        },
      },
    });
  });

  it("sends files, past calls and their results in the shapes of the API", async () => {
    const { body } = await sentBy({
      ...contractRequests.text,
      messages: [
        {
          role: "user",
          parts: [
            { type: "text", text: "Read these." },
            { type: "file", mediaType: "application/pdf", base64: "cGRm" },
            { type: "file", mediaType: "image/png", base64: "aW1n" },
          ],
        },
        { role: "assistant", text: "", toolCalls: [{ id: "call.1:a", name: "find_slots", input: "not an object" }] },
        { role: "tool", results: [{ callId: "call.1:a", ok: false, content: "" }] },
        { role: "assistant", text: "", toolCalls: [] },
      ],
    });
    expect((body as { messages: unknown }).messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Read these." },
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: "cGRm" } },
          { type: "image", source: { type: "base64", media_type: "image/png", data: "aW1n" } },
        ],
      },
      { role: "assistant", content: [{ type: "tool_use", id: "call_1_a", name: "find_slots", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1_a", content: "(no content)", is_error: true }] },
    ]);
  });

  it("refuses a file that is too large before sending it", async () => {
    const sent: Sent[] = [];
    const big = "a".repeat(10 * 1024 * 1024 + 1);
    const { error } = await play(claude(claudeScenarios.text, { sent }), {
      ...contractRequests.text,
      messages: [{ role: "user", parts: [{ type: "file", mediaType: "image/png", base64: big }] }],
    });
    expect(error).toMatchObject({ code: "invalid_input", retryable: false });
    expect((error as AppError).message).toContain("10 MB");
    expect(sent).toEqual([]);
  });
});
