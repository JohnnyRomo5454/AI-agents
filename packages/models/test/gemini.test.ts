import type { ModelRequest } from "@ai-agents/contracts";
import { requestedWait } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { GeminiModel, geminiEmbeddings, providerPrices, type GeminiOptions } from "../src/index.ts";
import { contractRequests, embeddingProviderContract, modelProviderContract, type CreateModel } from "../src/testing/index.ts";
import { answer, failure, GEMINI_SOURCE, geminiScenarios, vectorsOf } from "./fixtures/gemini.ts";
import { play } from "./fixtures/play.ts";
import { events, serve, type Fixture, type Sent } from "./fixtures/serve.ts";
import { embeddingFetch, vectorOf, words } from "./fixtures/vectors.ts";

const gemini = (fixtures: Fixture | Fixture[], options: Partial<GeminiOptions> & { chunk?: number; sent?: Sent[] } = {}): GeminiModel => {
  const { chunk, sent, ...rest } = options;
  const served = { ...(chunk === undefined ? {} : { chunk }), ...(sent === undefined ? {} : { sent }) };
  return new GeminiModel({ apiKey: "test-key", fetch: serve(fixtures, served), ...rest });
};

const create: CreateModel = (scenario) => gemini(geminiScenarios[scenario]);
const fixed = (body: string): Fixture => ({ source: GEMINI_SOURCE, body });

describe("GeminiModel", () => {
  it.each(modelProviderContract)("$name", ({ check }) => check(create));

  it("says where every recording comes from", () => {
    for (const { source } of Object.values(geminiScenarios)) expect(source).toMatch(/\[VERIFICAR\].+https:\/\//);
  });

  it("gives an id to the calls that come without one, and keeps the signature", async () => {
    const calls = [
      { name: "book", args: { name: "José Peña 😀" }, signature: "c2ln" },
      { name: "note", args: { text: "Mañana" } },
    ];
    for (const chunk of [1, 3]) {
      expect((await play(gemini(fixed(answer({ calls })), { chunk }), contractRequests.tools)).calls).toEqual([
        { id: "call_1", name: "book", input: { name: "José Peña 😀" }, signature: "c2ln" },
        { id: "call_2", name: "note", input: { text: "Mañana" } },
      ]);
    }
  });

  it("never shows the thinking of the model", async () => {
    const { text } = await play(gemini(fixed(answer({ thought: "The customer wants Tuesday.", text: ["Yes."] }))));
    expect(text).toBe("Yes.");
  });

  it("counts thinking as output and cached tokens inside the input", async () => {
    const { done } = await play(gemini(geminiScenarios.cached));
    expect(done?.usage).toEqual({ inputTokens: 100, outputTokens: 12, cachedInputTokens: 80 });
  });

  it("names a numbered snapshot as the model that was asked for, so its price is found", async () => {
    expect((await play(gemini(fixed(answer({ model: "gemini-3.8-flash-001" }))))).done?.model).toBe("gemini-3.8-flash");
    expect((await play(gemini(fixed(answer({ model: "gemini-3.8-flash-lite" }))))).done?.model).toBe("gemini-3.8-flash-lite");
  });

  it("says refused when the question itself is blocked", async () => {
    const blocked = events({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" }, usageMetadata: { promptTokenCount: 9 } });
    const { done } = await play(gemini(fixed(blocked)));
    expect(done).toMatchObject({ reason: "refused", usage: { inputTokens: 9 } });
  });

  it.each(["MALFORMED_FUNCTION_CALL", "MISSING_THOUGHT_SIGNATURE", "OTHER"])("discards an answer that ended with %s", async (finish) => {
    const { calls, done, error } = await play(gemini(fixed(answer({ calls: [{ name: "book", args: {} }], finish }))), contractRequests.tools);
    expect({ calls, done }).toEqual({ calls: [], done: undefined });
    expect(error).toMatchObject({ code: "unavailable", retryable: true });
  });

  it("keeps the wait that the body of a 429 asks for", async () => {
    const { error } = await play(gemini(geminiScenarios.rate_limited));
    expect(requestedWait(error)).toBe(7000);
    expect(requestedWait((await play(gemini(failure(429, "RESOURCE_EXHAUSTED", { "retry-after": "3" })))).error)).toBe(3000);
    expect(requestedWait((await play(gemini(failure(429, "RESOURCE_EXHAUSTED")))).error)).toBeUndefined();
  });

  it("translates an error that arrives in the middle of an answer", async () => {
    const body = events({ candidates: [{ content: { parts: [{ text: "Yes, we" }] } }] }, { error: { code: 529, status: "UNAVAILABLE" } });
    const { text, error } = await play(gemini(fixed(body)));
    expect(text).toBe("Yes, we");
    expect(error).toMatchObject({ code: "unavailable", retryable: true });
  });

  it("fails when the answer is empty", async () => {
    expect((await play(gemini(fixed("")))).error).toMatchObject({ code: "unavailable", retryable: true });
  });

  it("has a price for the models of its tiers", () => {
    expect(Object.keys(providerPrices())).toEqual(expect.arrayContaining(["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-embedding-2"]));
  });
});

describe("the request to Gemini", () => {
  const sentBy = async (request: ModelRequest): Promise<Sent> => {
    const sent: Sent[] = [];
    await play(gemini(geminiScenarios.text, { sent }), request);
    return sent[0] as Sent;
  };

  it("sends the key in a header, never in the address", async () => {
    const { url, headers, body } = await sentBy({ ...contractRequests.tools, maxOutputTokens: 321 });
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse");
    expect(headers.get("x-goog-api-key")).toBe("test-key");
    expect(body).toMatchObject({
      systemInstruction: { parts: [{ text: contractRequests.text.system }] },
      tools: [{ functionDeclarations: [{ name: "find_slots", parametersJsonSchema: { type: "object" } }] }],
      generationConfig: { maxOutputTokens: 321, thinkingConfig: { thinkingLevel: "LOW" } },
    });
  });

  it("asks for JSON of the schema", async () => {
    const { body } = await sentBy(contractRequests.structured);
    expect((body as { generationConfig: unknown }).generationConfig).toMatchObject({
      responseMimeType: "application/json",
      responseJsonSchema: contractRequests.structured.outputSchema.schema,
    });
  });

  it("names each result, puts them in the order of their calls and signs the calls that need it", async () => {
    const { body } = await sentBy({
      ...contractRequests.text,
      messages: [
        { role: "user", parts: [{ type: "file", mediaType: "application/pdf", base64: "cGRm" }] },
        {
          role: "assistant",
          text: "",
          toolCalls: [
            { id: "a", name: "find_slots", input: { day: "tuesday" } },
            { id: "b", name: "search_docs", input: { query: "price" } },
          ],
        },
        {
          role: "tool",
          results: [
            { callId: "b", ok: false, content: "Nothing found." },
            { callId: "a", ok: true, content: '["15:00"]' },
          ],
        },
        { role: "assistant", text: "", toolCalls: [{ id: "c", name: "book_visit", input: {}, signature: "cmVhbA==" }] },
        { role: "tool", results: [{ callId: "c", ok: true, content: "ok" }] },
      ],
    });
    expect((body as { contents: unknown }).contents).toEqual([
      { role: "user", parts: [{ inlineData: { mimeType: "application/pdf", data: "cGRm" } }] },
      {
        role: "model",
        parts: [
          { functionCall: { id: "a", name: "find_slots", args: { day: "tuesday" } }, thoughtSignature: "skip_thought_signature_validator" },
          { functionCall: { id: "b", name: "search_docs", args: { query: "price" } } },
        ],
      },
      {
        role: "user",
        parts: [
          { functionResponse: { id: "a", name: "find_slots", response: { output: '["15:00"]' } } },
          { functionResponse: { id: "b", name: "search_docs", response: { error: "Nothing found." } } },
        ],
      },
      { role: "model", parts: [{ functionCall: { id: "c", name: "book_visit", args: {} }, thoughtSignature: "cmVhbA==" }] },
      { role: "user", parts: [{ functionResponse: { id: "c", name: "book_visit", response: { output: "ok" } } }] },
    ]);
  });
});

const textsOf = (body: unknown): string[] => (body as { requests: { content: { parts: { text: string }[] } }[] }).requests.map(({ content }) => content.parts[0]?.text ?? "");
// The words that say the purpose are the same in every text, so they are left out of the fake vectors.
const bare = (text: string): string => text.replace(/^(task: search result \| query: |title: none \| text: )/, "");

describe("Gemini embeddings", () => {
  const recorded = () =>
    geminiEmbeddings({
      apiKey: "test-key",
      fetch: embeddingFetch(textsOf, (texts) => vectorsOf(texts.map((text) => vectorOf(bare(text), 768)), texts.reduce((total, text) => total + words(bare(text)).length, 0))),
    });

  it.each(embeddingProviderContract)("$name", ({ check }) => check(recorded));

  it("says in the text whether it is a question or a document", async () => {
    const sent: Sent[] = [];
    const provider = geminiEmbeddings({ apiKey: "test-key", fetch: serve(vectorsOf([Array<number>(768).fill(1)], 3), { chunk: 4096, sent }) });
    await provider.embed(["hello"], "query");
    await provider.embed(["hello"], "document");
    expect(sent.map(({ body }) => textsOf(body))).toEqual([["task: search result | query: hello"], ["title: none | text: hello"]]);
    expect(sent[0]?.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents");
    expect(sent[0]?.body).toMatchObject({ requests: [{ model: "models/gemini-embedding-2", outputDimensionality: 768 }] });
  });

  it("estimates the tokens, on the high side, when the answer does not count them", async () => {
    const provider = geminiEmbeddings({ apiKey: "test-key", fetch: serve(vectorsOf([Array<number>(768).fill(1)]), { chunk: 4096 }) });
    expect((await provider.embed(["hello"], "query")).inputTokens).toBeGreaterThanOrEqual(words("task: search result | query: hello").length);
  });
});
