import { AppError, type Clock, type EmbeddingProvider, type ModelEvent, type ModelMessage, type ModelProvider, type ModelRequest, type TokenUsage } from "@ai-agents/contracts";
import { systemClock } from "@ai-agents/core";
import { z } from "zod";
import { guardStream } from "../stream.ts";
import { defaultEmbeddings, defaultTiers, type EmbeddingChoice, type OpenAiTier, type Tiers } from "./config.ts";
import { embeddingProvider } from "./embeddings.ts";
import { post } from "./http.ts";
import { closedObjects, mapSchema, type Schema } from "./schema.ts";
import { assertSize, contentOf, megabytes, namedModel, parseArguments, providerError, read, readJson, type SizeLimits } from "./shared.ts";
import { serverSentEvents } from "./sse.ts";

/**
 * Responses API. Shapes from the types of the official `openai` package (7.82.1), resources/responses.
 * Files: 50 MB in all, https://developers.openai.com/api/docs/guides/file-inputs. Images could be larger; this is enough.
 */
const LIMITS: SizeLimits = { image: megabytes(20), pdf: megabytes(50), request: megabytes(50) };

export interface OpenAiOptions {
  apiKey: string;
  tiers?: Partial<Tiers<OpenAiTier>>;
  baseUrl?: string;
  fetch?: typeof fetch;
  clock?: Clock;
  idleTimeoutMs?: number;
}

const BASE_URL = "https://api.openai.com/v1";

/** The kind of HTTP error that a code of the API stands for, when it arrives inside a stream. */
function statusOf(code: string): number {
  if (code === "insufficient_quota") return 402;
  if (code === "rate_limit_exceeded") return 429;
  return code.startsWith("invalid_") || code.includes("image") || code.endsWith("_policy") ? 400 : 500;
}

const errorSchema = z.object({ error: z.object({ code: z.string().nullish(), type: z.string().nullish() }) });
const errorCode = (body: unknown): string | undefined => {
  const parsed = errorSchema.safeParse(body);
  return parsed.success ? (parsed.data.error.code ?? parsed.data.error.type ?? undefined) : undefined;
};

/** Without credit the same request fails forever: it is not the passing 429 that waiting solves. */
async function postOpenAi(options: Parameters<typeof post>[0]): Promise<Response> {
  try {
    return await post(options);
  } catch (error) {
    if (error instanceof Error && error.message.includes("(insufficient_quota)")) throw providerError("OpenAI", 402, "insufficient_quota");
    throw error;
  }
}

function toItems(message: ModelMessage): unknown[] {
  if (message.role === "tool") {
    return message.results.map((result) => ({
      type: "function_call_output",
      call_id: result.callId,
      // This API has no field to say that a call failed.
      output: result.ok || result.content.startsWith("Error") ? contentOf(result) : `Error: ${contentOf(result)}`,
    }));
  }
  if (message.role === "assistant") {
    return [
      ...(message.text.trim() === "" ? [] : [{ role: "assistant", content: message.text }]),
      // Sent without the item `id`, so the reasoning items of that answer are not asked for.
      ...message.toolCalls.map(({ id, name, input }) => ({ type: "function_call", call_id: id, name, arguments: JSON.stringify(input ?? {}) })),
    ];
  }
  const content = message.parts.map((part) => {
    if (part.type === "text") return { type: "input_text", text: part.text };
    const url = `data:${part.mediaType};base64,${part.base64}`;
    return part.mediaType === "application/pdf"
      ? { type: "input_file", filename: "document.pdf", file_data: url }
      : { type: "input_image", detail: "auto", image_url: url };
  });
  return [{ role: "user", content }];
}

/** Strict mode wants every object closed and every property required. A schema that is not so goes without it. */
function isStrict(schema: Schema): boolean {
  let strict = true;
  mapSchema(schema, (node) => {
    const properties = Object.keys((node["properties"] as Schema | undefined) ?? {});
    const required = Array.isArray(node["required"]) ? node["required"] : [];
    if (node["type"] === "object" && (node["additionalProperties"] !== false || !properties.every((name) => required.includes(name)))) strict = false;
    return node;
  });
  return strict;
}

export function openAiRequest(request: ModelRequest, tier: OpenAiTier): Record<string, unknown> {
  const schema = request.outputSchema === undefined ? undefined : closedObjects(request.outputSchema.schema);
  return {
    model: tier.model,
    input: request.messages.flatMap(toItems),
    ...(request.system === "" ? {} : { instructions: request.system }),
    max_output_tokens: request.maxOutputTokens,
    stream: true,
    // Nothing of a customer is kept by the provider to be read back later.
    store: false,
    ...(tier.effort === undefined ? {} : { reasoning: { effort: tier.effort } }),
    ...(request.tools === undefined || request.tools.length === 0
      ? {}
      : { tools: request.tools.map(({ name, description, inputSchema }) => ({ type: "function", name, description, parameters: inputSchema, strict: false })) }),
    ...(schema === undefined || request.outputSchema === undefined
      ? {}
      : { text: { format: { type: "json_schema", name: request.outputSchema.name, schema, strict: isStrict(schema) } } }),
  };
}

const count = z.int().min(0);
const responseSchema = z.object({
  model: z.string(),
  usage: z
    .object({
      input_tokens: count,
      output_tokens: count,
      input_tokens_details: z.object({ cached_tokens: count.nullish(), cache_write_tokens: count.nullish() }).nullish(),
    })
    .nullish(),
  incomplete_details: z.object({ reason: z.string().nullish() }).nullish(),
  error: z.object({ code: z.string() }).nullish(),
});

/** Only what is read. An event that is not here changes nothing. */
const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("response.output_text.delta"), delta: z.string() }),
  z.object({ type: z.literal("response.refusal.delta") }),
  z.object({
    type: z.literal("response.output_item.done"),
    item: z.object({ type: z.string(), call_id: z.string().optional(), name: z.string().optional(), arguments: z.string().optional() }),
  }),
  z.object({ type: z.literal("response.completed"), response: responseSchema }),
  z.object({ type: z.literal("response.incomplete"), response: responseSchema }),
  z.object({ type: z.literal("response.failed"), response: responseSchema }),
  z.object({ type: z.literal("error"), code: z.string().nullish() }),
]);
const READ = new Set<string>(eventSchema.options.map((option) => option.shape.type.value));

function usageOf(usage: z.infer<typeof responseSchema>["usage"]): TokenUsage {
  if (!usage) throw new AppError("unavailable", "OpenAI ended without saying what it used");
  const inputTokens = usage.input_tokens;
  const cachedInputTokens = Math.min(usage.input_tokens_details?.cached_tokens ?? 0, inputTokens);
  const written = Math.min(usage.input_tokens_details?.cache_write_tokens ?? 0, inputTokens - cachedInputTokens);
  return { inputTokens, outputTokens: usage.output_tokens, cachedInputTokens, ...(written === 0 ? {} : { cacheWriteTokens: written }) };
}

export class OpenAiModel implements ModelProvider {
  readonly name = "openai";
  readonly #options: Required<Pick<OpenAiOptions, "apiKey" | "baseUrl" | "fetch" | "clock">> & { idleTimeoutMs?: number };
  readonly #tiers: Tiers<OpenAiTier>;

  constructor({ apiKey, tiers, baseUrl = BASE_URL, fetch: send = fetch, clock = systemClock, idleTimeoutMs }: OpenAiOptions) {
    if (apiKey === "") throw new AppError("unauthorized", "OpenAI needs an API key");
    this.#options = { apiKey, baseUrl, fetch: send, clock, ...(idleTimeoutMs === undefined ? {} : { idleTimeoutMs }) };
    this.#tiers = { ...defaultTiers("openai"), ...tiers };
  }

  stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const { idleTimeoutMs } = this.#options;
    return guardStream((connection, alive) => this.#events(request, connection, alive), { signal, ...(idleTimeoutMs === undefined ? {} : { idleTimeoutMs }) });
  }

  async *#events(request: ModelRequest, signal: AbortSignal, alive: () => void): AsyncGenerator<ModelEvent, void, undefined> {
    assertSize("OpenAI", request, LIMITS);
    const { apiKey, baseUrl, fetch: send, clock } = this.#options;
    const response = await postOpenAi({
      provider: "OpenAI",
      url: `${baseUrl}/responses`,
      headers: { authorization: `Bearer ${apiKey}` },
      body: openAiRequest(request, this.#tiers[request.tier]),
      signal,
      fetch: send,
      now: () => clock.now(),
      errorCode,
    });

    const calls: ModelEvent[] = [];
    let refused = false;
    for await (const { data } of serverSentEvents(response.body ?? new ReadableStream<Uint8Array>())) {
      alive();
      if (data === "[DONE]") continue;
      const raw = read("OpenAI", z.looseObject({ type: z.string() }), readJson("OpenAI", data));
      if (!READ.has(raw.type)) continue;
      const event = read("OpenAI", eventSchema, raw);

      if (event.type === "response.output_text.delta") yield { type: "text", delta: event.delta };
      else if (event.type === "response.refusal.delta") refused = true;
      else if (event.type === "response.output_item.done") {
        const { item } = event;
        if (item.type !== "function_call") continue;
        const id = item.call_id ?? `call_${calls.length + 1}`;
        calls.push({ type: "tool_call", call: { id, name: item.name ?? "", input: parseArguments(item.arguments ?? "") } });
      } else if (event.type === "error") {
        const code = event.code ?? "server_error";
        throw providerError("OpenAI", statusOf(code), code);
      } else if (event.type === "response.failed") {
        const code = event.response.error?.code ?? "server_error";
        throw providerError("OpenAI", statusOf(code), code);
      } else {
        const { model, usage, incomplete_details } = event.response;
        const done = { type: "done" as const, usage: usageOf(usage), model: namedModel(model, this.#tiers[request.tier].model) };
        if (event.type === "response.incomplete") {
          const reason = incomplete_details?.reason;
          if (reason === "max_output_tokens") return yield { ...done, reason: "max_tokens" };
          if (reason === "content_filter") return yield { ...done, reason: "refused" };
          throw new AppError("unavailable", "OpenAI did not finish the answer");
        }
        // Calls of an answer that did not finish well can be cut: they only run after a full one.
        if (!refused) yield* calls;
        return yield { ...done, reason: refused ? "refused" : calls.length > 0 ? "tool_calls" : "end" };
      }
    }
  }
}

export interface OpenAiEmbeddingsOptions {
  apiKey: string;
  choice?: EmbeddingChoice;
  baseUrl?: string;
  fetch?: typeof fetch;
  clock?: Clock;
  timeoutMs?: number;
}

const embeddingsSchema = z.object({
  data: z.array(z.object({ index: z.int().min(0), embedding: z.array(z.number()) })),
  usage: z.object({ prompt_tokens: count }),
});

export function openAiEmbeddings(options: OpenAiEmbeddingsOptions): EmbeddingProvider {
  const { apiKey, choice = defaultEmbeddings("openai"), baseUrl = BASE_URL, fetch: send = fetch, clock = systemClock, timeoutMs = 30_000 } = options;
  if (apiKey === "") throw new AppError("unauthorized", "OpenAI needs an API key");
  return embeddingProvider({
    name: "openai",
    ...choice,
    batchSize: 100,
    timeoutMs,
    // The same vectors serve to search and to be searched: the purpose changes nothing here.
    send: async (texts, _purpose, signal) => {
      const response = await postOpenAi({
        provider: "OpenAI",
        url: `${baseUrl}/embeddings`,
        headers: { authorization: `Bearer ${apiKey}` },
        body: { model: choice.model, input: texts, dimensions: choice.dimensions, encoding_format: "float" },
        signal,
        fetch: send,
        now: () => clock.now(),
        errorCode,
      });
      const { data, usage } = read("OpenAI", embeddingsSchema, await response.json().catch(() => null));
      return { vectors: data.toSorted((a, b) => a.index - b.index).map(({ embedding }) => embedding), inputTokens: usage.prompt_tokens };
    },
  });
}
