import { AppError, type Clock, type EmbeddingProvider, type ModelEvent, type ModelMessage, type ModelProvider, type ModelRequest, type TokenUsage, type ToolCall } from "@ai-agents/contracts";
import { systemClock } from "@ai-agents/core";
import { z } from "zod";
import { guardStream } from "../stream.ts";
import { defaultEmbeddings, defaultTiers, type EmbeddingChoice, type GeminiTier, type Tiers } from "./config.ts";
import { embeddingProvider } from "./embeddings.ts";
import { post } from "./http.ts";
import { withoutKeywords } from "./schema.ts";
import { asObject, assertSize, contentOf, inCallOrder, megabytes, namedModel, providerError, read, readJson, type SizeLimits } from "./shared.ts";
import { serverSentEvents } from "./sse.ts";

/**
 * Gemini API, `streamGenerateContent`. Shapes from the types of the official `@google/genai` package (3.12.0).
 * Images inside a request: 20 MB in all, https://ai.google.dev/gemini-api/docs/image-understanding. A PDF can be
 * larger, https://ai.google.dev/gemini-api/docs/file-input-methods: the smaller limit is kept for both.
 */
const LIMITS: SizeLimits = { image: megabytes(20), pdf: megabytes(20), request: megabytes(20) };

const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

/**
 * Gemini refuses a call that goes back without the signature it came with. This value is the documented way
 * to send a call that Gemini did not make, as one of another provider or one that a person approved.
 * https://ai.google.dev/gemini-api/docs/thought-signatures. To try with a real key: docs/providers.md.
 */
const NO_SIGNATURE = "skip_thought_signature_validator";

export interface GeminiOptions {
  apiKey: string;
  tiers?: Partial<Tiers<GeminiTier>>;
  baseUrl?: string;
  fetch?: typeof fetch;
  clock?: Clock;
  idleTimeoutMs?: number;
}

const errorSchema = z.object({
  error: z.object({
    code: z.int().optional(),
    status: z.string().optional(),
    details: z.array(z.looseObject({ retryDelay: z.string().optional() })).optional(),
  }),
});

const errorCode = (body: unknown): string | undefined => errorSchema.safeParse(body).data?.error.status;

/** A 429 can say how long to wait in a `RetryInfo` detail, as `"17s"`. Without it, the usual wait. */
function waitInBody(body: unknown): number | undefined {
  const delay = errorSchema.safeParse(body).data?.error.details?.find(({ retryDelay }) => retryDelay !== undefined)?.retryDelay;
  const seconds = /^(\d+(?:\.\d+)?)s$/.exec(delay ?? "")?.[1];
  return seconds === undefined ? undefined : Math.ceil(Number(seconds) * 1000);
}

function toContents(messages: readonly ModelMessage[]): unknown[] {
  // Results carry the name of their tool, which this API asks for and the message does not say.
  const names = new Map<string, string>();
  return inCallOrder(messages).flatMap((message): unknown[] => {
    if (message.role === "tool") {
      const parts = message.results.map((result) => ({
        functionResponse: {
          id: result.callId,
          name: names.get(result.callId) ?? "unknown",
          response: result.ok ? { output: contentOf(result) } : { error: contentOf(result) },
        },
      }));
      return [{ role: "user", parts }];
    }
    if (message.role === "assistant") {
      for (const { id, name } of message.toolCalls) names.set(id, name);
      const calls = message.toolCalls.map(({ id, name, input, signature }, index) => {
        // Only the first call of a step is signed.
        const thoughtSignature = signature ?? (index === 0 ? NO_SIGNATURE : undefined);
        return { functionCall: { id, name, args: asObject(input) }, ...(thoughtSignature === undefined ? {} : { thoughtSignature }) };
      });
      const parts = [...(message.text.trim() === "" ? [] : [{ text: message.text }]), ...calls];
      return parts.length === 0 ? [] : [{ role: "model", parts }];
    }
    const parts = message.parts.flatMap((part): unknown[] => {
      if (part.type === "file") return [{ inlineData: { mimeType: part.mediaType, data: part.base64 } }];
      return part.text === "" ? [] : [{ text: part.text }];
    });
    return parts.length === 0 ? [] : [{ role: "user", parts }];
  });
}

export function geminiRequest(request: ModelRequest, tier: GeminiTier): Record<string, unknown> {
  const format =
    request.outputSchema === undefined
      ? {}
      : { responseMimeType: "application/json", responseJsonSchema: withoutKeywords(request.outputSchema.schema, (key) => key === "$schema") };
  return {
    contents: toContents(request.messages),
    ...(request.system === "" ? {} : { systemInstruction: { parts: [{ text: request.system }] } }),
    ...(request.tools === undefined || request.tools.length === 0
      ? {}
      : { tools: [{ functionDeclarations: request.tools.map(({ name, description, inputSchema }) => ({ name, description, parametersJsonSchema: inputSchema })) }] }),
    generationConfig: {
      maxOutputTokens: request.maxOutputTokens,
      ...(tier.thinkingLevel === undefined ? {} : { thinkingConfig: { thinkingLevel: tier.thinkingLevel.toUpperCase() } }),
      ...format,
    },
  };
}

const count = z.int().min(0);
const chunkSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z
              .array(
                z.object({
                  text: z.string().optional(),
                  thought: z.boolean().optional(),
                  thoughtSignature: z.string().optional(),
                  functionCall: z.object({ id: z.string().optional(), name: z.string(), args: z.unknown() }).optional(),
                }),
              )
              .optional(),
          })
          .optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  usageMetadata: z
    .object({
      promptTokenCount: count.optional(),
      cachedContentTokenCount: count.optional(),
      candidatesTokenCount: count.optional(),
      thoughtsTokenCount: count.optional(),
    })
    .optional(),
  modelVersion: z.string().optional(),
  error: errorSchema.shape.error.optional(),
});

type Chunk = z.infer<typeof chunkSchema>;

function usageOf(usage: Chunk["usageMetadata"]): TokenUsage {
  const inputTokens = usage?.promptTokenCount ?? 0;
  return {
    inputTokens,
    // Thinking is charged as output.
    outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
    cachedInputTokens: Math.min(usage?.cachedContentTokenCount ?? 0, inputTokens),
  };
}

const REFUSALS = new Set(["SAFETY", "RECITATION", "LANGUAGE", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION"]);

export class GeminiModel implements ModelProvider {
  readonly name = "gemini";
  readonly #options: Required<Pick<GeminiOptions, "apiKey" | "baseUrl" | "fetch" | "clock">> & { idleTimeoutMs?: number };
  readonly #tiers: Tiers<GeminiTier>;

  constructor({ apiKey, tiers, baseUrl = BASE_URL, fetch: send = fetch, clock = systemClock, idleTimeoutMs }: GeminiOptions) {
    if (apiKey === "") throw new AppError("unauthorized", "Gemini needs an API key");
    this.#options = { apiKey, baseUrl, fetch: send, clock, ...(idleTimeoutMs === undefined ? {} : { idleTimeoutMs }) };
    this.#tiers = { ...defaultTiers("gemini"), ...tiers };
  }

  stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const { idleTimeoutMs } = this.#options;
    return guardStream((connection, alive) => this.#events(request, connection, alive), { signal, ...(idleTimeoutMs === undefined ? {} : { idleTimeoutMs }) });
  }

  async *#events(request: ModelRequest, signal: AbortSignal, alive: () => void): AsyncGenerator<ModelEvent, void, undefined> {
    assertSize("Gemini", request, LIMITS);
    const { apiKey, baseUrl, fetch: send, clock } = this.#options;
    const tier = this.#tiers[request.tier];
    const response = await post({
      provider: "Gemini",
      url: `${baseUrl}/models/${encodeURIComponent(tier.model)}:streamGenerateContent?alt=sse`,
      // In a header: a key in the address ends up in logs.
      headers: { "x-goog-api-key": apiKey },
      body: geminiRequest(request, tier),
      signal,
      fetch: send,
      now: () => clock.now(),
      errorCode,
      waitInBody,
    });

    const calls: ToolCall[] = [];
    let usage: Chunk["usageMetadata"];
    for await (const { data } of serverSentEvents(response.body ?? new ReadableStream<Uint8Array>())) {
      alive();
      const chunk = read("Gemini", chunkSchema, readJson("Gemini", data));
      if (chunk.error !== undefined) throw providerError("Gemini", chunk.error.code ?? 500, chunk.error.status ?? "");
      usage = chunk.usageMetadata ?? usage;
      const done = () => ({ type: "done" as const, usage: usageOf(usage), model: namedModel(chunk.modelVersion, tier.model) });
      if (chunk.promptFeedback?.blockReason !== undefined) return yield { ...done(), reason: "refused" };

      const candidate = chunk.candidates?.[0];
      for (const part of candidate?.content?.parts ?? []) {
        if (part.functionCall !== undefined) {
          const { id, name, args } = part.functionCall;
          const signature = part.thoughtSignature === undefined ? {} : { signature: part.thoughtSignature };
          // The id can be missing, and the result has to be matched with its call.
          calls.push({ id: id ?? `call_${calls.length + 1}`, name, input: args ?? {}, ...signature });
        } else if (part.text !== undefined && part.text !== "" && part.thought !== true) {
          yield { type: "text", delta: part.text };
        }
      }

      const finish = candidate?.finishReason;
      if (finish === undefined) continue;
      if (finish === "STOP") {
        for (const call of calls) yield { type: "tool_call", call };
        return yield { ...done(), reason: calls.length > 0 ? "tool_calls" : "end" };
      }
      if (finish === "MAX_TOKENS") return yield { ...done(), reason: "max_tokens" };
      if (REFUSALS.has(finish)) return yield { ...done(), reason: "refused" };
      throw new AppError("unavailable", `Gemini ended without a usable answer (${/^\w{1,40}$/.test(finish) ? finish : "unknown"})`);
    }
  }
}

export interface GeminiEmbeddingsOptions {
  apiKey: string;
  choice?: EmbeddingChoice;
  baseUrl?: string;
  fetch?: typeof fetch;
  clock?: Clock;
  timeoutMs?: number;
}

const embeddingsSchema = z.object({
  embeddings: z.array(z.object({ values: z.array(z.number()) })),
  usageMetadata: z.object({ promptTokenCount: count.optional() }).optional(),
});

/** This model takes the purpose as words in the text, not as a `taskType` field: https://ai.google.dev/gemini-api/docs/embeddings */
const forPurpose = (text: string, purpose: "document" | "query"): string =>
  purpose === "query" ? `task: search result | query: ${text}` : `title: none | text: ${text}`;

export function geminiEmbeddings(options: GeminiEmbeddingsOptions): EmbeddingProvider {
  const { apiKey, choice = defaultEmbeddings("gemini"), baseUrl = BASE_URL, fetch: send = fetch, clock = systemClock, timeoutMs = 30_000 } = options;
  if (apiKey === "") throw new AppError("unauthorized", "Gemini needs an API key");
  const model = `models/${choice.model}`;
  return embeddingProvider({
    name: "gemini",
    ...choice,
    batchSize: 100,
    timeoutMs,
    send: async (texts, purpose, signal) => {
      const sent = texts.map((text) => forPurpose(text, purpose));
      const response = await post({
        provider: "Gemini",
        url: `${baseUrl}/${model}:batchEmbedContents`,
        headers: { "x-goog-api-key": apiKey },
        body: { requests: sent.map((text) => ({ model, content: { parts: [{ text }] }, outputDimensionality: choice.dimensions })) },
        signal,
        fetch: send,
        now: () => clock.now(),
        errorCode,
        waitInBody,
      });
      const { embeddings, usageMetadata } = read("Gemini", embeddingsSchema, await response.json().catch(() => null));
      // Without a count in the answer, it is estimated on the high side so a budget is not passed.
      const inputTokens = usageMetadata?.promptTokenCount ?? sent.reduce((total, text) => total + Math.ceil(text.length / 3), 0);
      return { vectors: embeddings.map(({ values }) => values), inputTokens };
    },
  });
}
