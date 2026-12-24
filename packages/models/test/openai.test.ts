import type { AppError, ModelRequest } from "@ai-agents/contracts";
import { requestedWait } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { OpenAiModel, openAiEmbeddings, providerPrices, type OpenAiOptions } from "../src/index.ts";
import { contractRequests, embeddingProviderContract, modelProviderContract, type CreateModel } from "../src/testing/index.ts";
import { answer, failure, openAiScenarios, streamError, vectorsOf } from "./fixtures/openai.ts";
import { play } from "./fixtures/play.ts";
import { serve, type Fixture, type Sent } from "./fixtures/serve.ts";

const openai = (fixtures: Fixture | Fixture[], options: Partial<OpenAiOptions> & { chunk?: number; sent?: Sent[] } = {}): OpenAiModel => {
  const { chunk, sent, ...rest } = options;
  const served = { ...(chunk === undefined ? {} : { chunk }), ...(sent === undefined ? {} : { sent }) };
  return new OpenAiModel({ apiKey: "test-key", fetch: serve(fixtures, served), ...rest });
};

const create: CreateModel = (scenario) => openai(openAiScenarios[scenario]);
const fixed = (body: string): Fixture => ({ source: "test", body });

describe("OpenAiModel", () => {
  it.each(modelProviderContract)("$name", ({ check }) => check(create));

  it("says where every recording comes from", () => {
    for (const { source } of Object.values(openAiScenarios)) expect(source).toMatch(/\[VERIFICAR\].+https:\/\//);
  });

  it("keeps apart two calls whose pieces arrive mixed, with accents and emojis cut in half", async () => {
    const pieces = (value: object): string[] => [...JSON.stringify(value)];
    const fixture = fixed(
      answer({
        calls: [
          { id: "call_a", name: "book", json: pieces({ name: "José Peña" }) },
          { id: "call_b", name: "note", json: pieces({ text: "Mañana sí 😀👍" }) },
        ],
      }),
    );
    for (const chunk of [1, 3]) {
      expect((await play(openai(fixture, { chunk }), contractRequests.tools)).calls).toEqual([
        { id: "call_a", name: "book", input: { name: "José Peña" } },
        { id: "call_b", name: "note", input: { text: "Mañana sí 😀👍" } },
      ]);
    }
  });

  it("counts cached and written tokens inside the input", async () => {
    const { done } = await play(openai(openAiScenarios.cached));
    expect(done?.usage).toEqual({ inputTokens: 110, outputTokens: 12, cachedInputTokens: 80, cacheWriteTokens: 10 });
  });

  it("treats a filtered answer as refused and runs no call of an answer that did not finish", async () => {
    const calls = [{ id: "call_1", name: "book", json: ["{}"] }];
    for (const [incomplete, reason] of [["content_filter", "refused"], ["max_output_tokens", "max_tokens"]] as const) {
      const result = await play(openai(fixed(answer({ calls, incomplete }))), contractRequests.tools);
      expect({ calls: result.calls, reason: result.done?.reason }).toEqual({ calls: [], reason });
    }
  });

  it.each([
    [{ "retry-after": "7" }, 7000],
    [{ "retry-after-ms": "900" }, 900],
    [{}, undefined],
  ])("keeps the wait that a 429 asks for: %o", async (headers, wait) => {
    const { error } = await play(openai(failure(429, "rate_limit_exceeded", headers)));
    expect(error).toMatchObject({ code: "rate_limited", retryable: true });
    expect(requestedWait(error)).toBe(wait);
  });

  it("does not suggest trying again when the account ran out of credit", async () => {
    const { error } = await play(openai(failure(429, "insufficient_quota")));
    expect(error).toMatchObject({ code: "forbidden", retryable: false });
  });

  it.each([
    [{ type: "error", code: "rate_limit_exceeded", message: "x" }, "rate_limited"],
    [{ type: "error", code: null, message: "x" }, "unavailable"],
    [{ type: "response.failed", response: { model: "m", error: { code: "server_error" } } }, "unavailable"],
    [{ type: "response.failed", response: { model: "m", error: { code: "invalid_image" } } }, "invalid_input"],
  ])("translates an error that arrives in the middle of an answer: %o", async (event, code) => {
    const { text, error } = await play(openai(streamError(event)));
    expect(text).toBe("Yes, we");
    expect(error).toMatchObject({ code });
  });

  it("fails, without repeating anything, when the provider sends something that cannot be read", async () => {
    for (const body of ["data: <html>\n\n", 'data: {"type":"response.completed","response":{"model":1}}\n\n', "", "data: [DONE]\n\n"]) {
      const { error } = await play(openai(fixed(body)));
      expect(error).toMatchObject({ code: "unavailable", retryable: true });
      expect((error as AppError).message).not.toContain("<html>");
    }
  });

  it("is unavailable when it cannot be reached", async () => {
    const offline = new OpenAiModel({ apiKey: "test-key", fetch: () => Promise.reject(new TypeError("fetch failed")) });
    expect((await play(offline)).error).toMatchObject({ code: "unavailable", retryable: true });
  });

  it("has a price for the models of its tiers", () => {
    expect(Object.keys(providerPrices())).toEqual(expect.arrayContaining(["gpt-6.2-sol", "gpt-6-luna", "text-embedding-3-small"]));
  });
});

describe("the request to OpenAI", () => {
  const sentBy = async (request: ModelRequest): Promise<Sent> => {
    const sent: Sent[] = [];
    await play(openai(openAiScenarios.text, { sent }), request);
    return sent[0] as Sent;
  };

  it("keeps nothing at the provider and uses the model of the tier", async () => {
    const { url, headers, body } = await sentBy({ ...contractRequests.tools, maxOutputTokens: 321 });
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(headers.get("authorization")).toBe("Bearer test-key");
    expect(body).toMatchObject({
      model: "gpt-6.2-sol",
      max_output_tokens: 321,
      stream: true,
      store: false,
      reasoning: { effort: "low" },
      instructions: contractRequests.text.system,
      tools: [{ type: "function", name: "find_slots", strict: false }],
    });
    expect((await sentBy({ ...contractRequests.text, tier: "fast" })).body).toMatchObject({ model: "gpt-6-luna" });
  });

  it("asks for strict output only when the schema allows it", async () => {
    const strict = async (schema: Record<string, unknown>) =>
      ((await sentBy({ ...contractRequests.text, outputSchema: { name: "out", schema } })).body as { text: { format: { strict: boolean } } }).text.format.strict;
    const day = { type: "string" };
    expect(await strict({ type: "object", required: ["day"], properties: { day } })).toBe(true);
    expect(await strict({ type: "object", required: [], properties: { day } })).toBe(false);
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
        { role: "assistant", text: "Let me see.", toolCalls: [{ id: "call_1", name: "find_slots", input: { day: "tuesday" } }] },
        { role: "tool", results: [{ callId: "call_1", ok: false, content: "No free times." }] },
      ],
    });
    expect((body as { input: unknown }).input).toEqual([
      {
        role: "user",
        content: [
          { type: "input_text", text: "Read these." },
          { type: "input_file", filename: "document.pdf", file_data: "data:application/pdf;base64,cGRm" },
          { type: "input_image", detail: "auto", image_url: "data:image/png;base64,aW1n" },
        ],
      },
      { role: "assistant", content: "Let me see." },
      { type: "function_call", call_id: "call_1", name: "find_slots", arguments: '{"day":"tuesday"}' },
      { type: "function_call_output", call_id: "call_1", output: "Error: No free times." },
    ]);
  });
});

/** Gives each text the vector that a small local rule would give, so similar texts stay close. */
function recordedEmbeddings() {
  const words = (text: string): string[] => text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const vectorOf = (text: string): number[] => {
    const vector = Array.from({ length: 1536 }, () => 0.001);
    for (const word of words(text)) {
      const place = [...word].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 1536, 7);
      vector[place] = (vector[place] ?? 0) + 1;
    }
    return vector;
  };
  const send: typeof fetch = (url, init) => {
    const { input } = JSON.parse(init?.body as string) as { input: string[] };
    return serve(vectorsOf(input.map(vectorOf), input.reduce((sum, text) => sum + words(text).length, 0)), { chunk: 4096 })(url, init);
  };
  return openAiEmbeddings({ apiKey: "test-key", fetch: send });
}

describe("OpenAI embeddings", () => {
  it.each(embeddingProviderContract)("$name", ({ check }) => check(recordedEmbeddings));

  it("sends long lists in batches and keeps their order", async () => {
    const sent: Sent[] = [];
    const vector = (value: number): number[] => Array.from({ length: 1536 }, () => value);
    const first = vectorsOf(Array.from({ length: 100 }, (_, index) => vector(index + 1)), 100);
    const second = vectorsOf([vector(101)], 1);
    const provider = openAiEmbeddings({ apiKey: "test-key", fetch: serve([first, second], { chunk: 65536, sent }) });
    const { vectors, inputTokens } = await provider.embed(Array.from({ length: 101 }, (_, index) => `text ${index}`), "document");
    expect(vectors.map((each) => each[0])).toEqual(Array.from({ length: 101 }, (_, index) => index + 1));
    expect(inputTokens).toBe(101);
    expect(sent.map(({ body }) => (body as { input: string[] }).input.length)).toEqual([100, 1]);
    expect(sent[0]?.body).toMatchObject({ model: "text-embedding-3-small", dimensions: 1536, encoding_format: "float" });
  });

  it.each([
    [vectorsOf([], 0), "fewer vectors than texts"],
    [vectorsOf([[1, 2]], 1), "vectors of another size"],
  ])("refuses an answer with %#: %s", async (fixture) => {
    const provider = openAiEmbeddings({ apiKey: "test-key", fetch: serve(fixture) });
    await expect(provider.embed(["hello"], "query")).rejects.toMatchObject({ code: "unavailable" });
  });

  it("turns a refusal into the error of the port", async () => {
    const provider = openAiEmbeddings({ apiKey: "test-key", fetch: serve(failure(429, "rate_limit_exceeded", { "retry-after": "2" })) });
    const error = await provider.embed(["hello"], "query").catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "rate_limited" });
    expect(requestedWait(error)).toBe(2000);
  });
});
