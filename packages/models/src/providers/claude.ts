import Anthropic from "@anthropic-ai/sdk";
import { AppError, type Clock, type ModelEvent, type ModelMessage, type ModelProvider, type ModelRequest, type TokenUsage } from "@ai-agents/contracts";
import { systemClock } from "@ai-agents/core";
import { guardStream } from "../stream.ts";
import { defaultTiers, type ClaudeTier, type Tiers } from "./config.ts";
import { closedObjects, mapSchema, withoutKeywords, type Schema } from "./schema.ts";
import { asObject, assertSize, contentOf, megabytes, parseArguments, providerError, retryAfterOf, type SizeLimits } from "./shared.ts";

/** https://platform.claude.com/docs/en/api/overview and /build-with-claude/vision, read on 2026-12-24. */
const LIMITS: SizeLimits = { image: megabytes(10), pdf: megabytes(32), request: megabytes(128) };

/** The API retries a declined request on another model. https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** An error that arrives inside a stream has a type and no status. https://platform.claude.com/docs/en/api/errors */
const STREAM_STATUS: Readonly<Record<string, number>> = {
  invalid_request_error: 400,
  authentication_error: 401,
  billing_error: 402,
  permission_error: 403,
  not_found_error: 404,
  request_too_large: 413,
  rate_limit_error: 429,
  api_error: 500,
  timeout_error: 504,
  overloaded_error: 529,
};

export interface ClaudeOptions {
  apiKey: string;
  /** Which model answers each tier, and how. Default: `models.json`. */
  tiers?: Partial<Tiers<ClaudeTier>>;
  baseUrl?: string;
  fetch?: typeof fetch;
  clock?: Clock;
  idleTimeoutMs?: number;
}

/** https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules */
const claudeSchema = (schema: Schema): Schema => {
  const anyOf = (node: Schema): Schema =>
    mapSchema(node, (child) => Object.fromEntries(Object.entries(child).map(([key, value]) => [key === "oneOf" ? "anyOf" : key, value])));
  const refused = (key: string, value: unknown): boolean =>
    ["$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "maxItems", "uniqueItems"].includes(key) ||
    (key === "minItems" && typeof value === "number" && value > 1);
  return closedObjects(anyOf(withoutKeywords(schema, refused)));
};

const safeId = (id: string): string => id.replace(/[^\w-]/g, "_");

function toMessage(message: ModelMessage): Anthropic.Beta.BetaMessageParam[] {
  if (message.role === "tool") {
    const content = message.results.map((result) => ({
      type: "tool_result" as const,
      tool_use_id: safeId(result.callId),
      content: contentOf(result),
      is_error: !result.ok,
    }));
    return [{ role: "user", content }];
  }
  if (message.role === "assistant") {
    const content: Anthropic.Beta.BetaContentBlockParam[] = [
      ...(message.text.trim() === "" ? [] : [{ type: "text" as const, text: message.text }]),
      ...message.toolCalls.map(({ id, name, input }) => ({ type: "tool_use" as const, id: safeId(id), name, input: asObject(input) })),
    ];
    return content.length === 0 ? [] : [{ role: "assistant", content }];
  }
  const content = message.parts.flatMap((part): Anthropic.Beta.BetaContentBlockParam[] => {
    if (part.type === "text") return part.text === "" ? [] : [{ type: "text", text: part.text }];
    const source = { type: "base64" as const, data: part.base64 };
    return part.mediaType === "application/pdf"
      ? [{ type: "document", source: { ...source, media_type: part.mediaType } }]
      : [{ type: "image", source: { ...source, media_type: part.mediaType } }];
  });
  return content.length === 0 ? [] : [{ role: "user", content }];
}

/** The body of the request. Separate so a test can read it without a network. */
export function claudeRequest(request: ModelRequest, tier: ClaudeTier): Anthropic.Beta.Messages.MessageCreateParamsStreaming {
  const effort = tier.effort === undefined ? {} : { effort: tier.effort };
  const format = request.outputSchema === undefined ? {} : { format: { type: "json_schema" as const, schema: claudeSchema(request.outputSchema.schema) } };
  const outputConfig = { ...effort, ...format };
  return {
    model: tier.model,
    max_tokens: request.maxOutputTokens,
    stream: true,
    // The mark on the instructions caches them together with the tools, which the API reads first.
    ...(request.system === "" ? {} : { system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }] }),
    messages: request.messages.flatMap(toMessage),
    ...(request.tools === undefined || request.tools.length === 0
      ? {}
      : {
          tools: request.tools.map(({ name, description, inputSchema }) => ({
            name,
            description,
            input_schema: inputSchema as Anthropic.Beta.BetaTool.InputSchema,
            eager_input_streaming: true,
          })),
        }),
    ...(Object.keys(outputConfig).length === 0 ? {} : { output_config: outputConfig }),
    ...(tier.thinking === "disabled" ? { thinking: { type: "disabled" } } : {}),
    ...(tier.serverFallback === true ? { betas: [FALLBACK_BETA], fallbacks: "default" } : {}),
  };
}

interface Counts {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

function toUsage(counts: readonly Counts[]): TokenUsage {
  let [fresh, output, read, written] = [0, 0, 0, 0];
  for (const usage of counts) {
    fresh += usage.input_tokens ?? 0;
    output += usage.output_tokens ?? 0;
    read += usage.cache_read_input_tokens ?? 0;
    written += usage.cache_creation_input_tokens ?? 0;
  }
  return { inputTokens: fresh + read + written, outputTokens: output, cachedInputTokens: read, ...(written === 0 ? {} : { cacheWriteTokens: written }) };
}

/** The last value that the stream gave for each number: the closing ones can leave some out. */
const merged = (first: Counts, last: Counts): Counts => ({
  input_tokens: last.input_tokens ?? first.input_tokens ?? 0,
  output_tokens: last.output_tokens ?? first.output_tokens ?? 0,
  cache_read_input_tokens: last.cache_read_input_tokens ?? first.cache_read_input_tokens ?? 0,
  cache_creation_input_tokens: last.cache_creation_input_tokens ?? first.cache_creation_input_tokens ?? 0,
});

export class ClaudeModel implements ModelProvider {
  readonly name = "claude";
  readonly #client: Anthropic;
  readonly #tiers: Tiers<ClaudeTier>;
  readonly #clock: Clock;
  readonly #idleTimeoutMs: number | undefined;

  constructor({ apiKey, tiers, baseUrl = "https://api.anthropic.com", fetch: send, clock = systemClock, idleTimeoutMs }: ClaudeOptions) {
    if (apiKey === "") throw new AppError("unauthorized", "Claude needs an API key");
    // Retries, waits and logs belong to the caller: the SDK must not add its own, nor read other credentials.
    this.#client = new Anthropic({ apiKey, authToken: null, baseURL: baseUrl, maxRetries: 0, logLevel: "off", ...(send === undefined ? {} : { fetch: send }) });
    this.#tiers = { ...defaultTiers("claude"), ...tiers };
    this.#clock = clock;
    this.#idleTimeoutMs = idleTimeoutMs;
  }

  stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const options = { signal, ...(this.#idleTimeoutMs === undefined ? {} : { idleTimeoutMs: this.#idleTimeoutMs }) };
    return guardStream((connection, alive) => this.#events(request, connection, alive), options);
  }

  async *#events(request: ModelRequest, signal: AbortSignal, alive: () => void): AsyncGenerator<ModelEvent> {
    assertSize("Claude", request, LIMITS);
    const calls = new Map<number, { id: string; name: string; json: string }>();
    let model = "";
    let started: Counts = {};
    let ended: Counts = {};
    let attempts: Counts[] = [];
    let stopReason: string | null = null;
    try {
      const stream = await this.#client.beta.messages.create(claudeRequest(request, this.#tiers[request.tier]), { signal });
      for await (const event of stream) {
        alive();
        if (event.type === "message_start") {
          model = event.message.model;
          started = event.message.usage;
        } else if (event.type === "content_block_start") {
          const block = event.content_block;
          if (block.type === "tool_use") calls.set(event.index, { id: block.id, name: block.name, json: "" });
          if (block.type === "fallback") {
            model = block.to.model;
            // A call that the declined model made must not run.
            calls.clear();
          }
        } else if (event.type === "content_block_delta") {
          if (event.delta.type === "text_delta") yield { type: "text", delta: event.delta.text };
          const call = calls.get(event.index);
          if (event.delta.type === "input_json_delta" && call !== undefined) call.json += event.delta.partial_json;
        } else if (event.type === "message_delta") {
          stopReason = event.delta.stop_reason ?? stopReason;
          ended = event.usage;
          const iterations = event.usage.iterations ?? [];
          // With a fallback the declined attempt is billed too. All of it is counted at the price of the model
          // that answered, which is never the cheaper one: the limit errs on the safe side.
          if (iterations.some(({ type }) => type === "fallback_message")) attempts = iterations;
        } else if (event.type === "message_stop") {
          const usage = attempts.length > 0 ? toUsage(attempts) : toUsage([merged(started, ended)]);
          yield* finish(stopReason, [...calls.values()], usage, model);
          return;
        }
      }
    } catch (error) {
      throw claudeError(error, this.#clock.now());
    }
  }
}

function* finish(stopReason: string | null, calls: { id: string; name: string; json: string }[], usage: TokenUsage, model: string): Generator<ModelEvent, void, undefined> {
  switch (stopReason) {
    case "tool_use":
      for (const { id, name, json } of calls) yield { type: "tool_call", call: { id, name, input: parseArguments(json) } };
      return yield { type: "done", reason: calls.length > 0 ? "tool_calls" : "end", usage, model };
    // Calls of an answer that did not end this way can be cut: none of them runs.
    case "end_turn":
    case "stop_sequence":
      return yield { type: "done", reason: "end", usage, model };
    case "max_tokens":
    case "model_context_window_exceeded":
      return yield { type: "done", reason: "max_tokens", usage, model };
    case "refusal":
      return yield { type: "done", reason: "refused", usage, model };
    case null:
    default:
      // "schema_enforcement_failed" among them: the answer is discarded and asking again can work.
      throw new AppError("unavailable", `Claude ended without a usable answer (${stopReason ?? "no reason"})`);
  }
}

function claudeError(error: unknown, now: Date): unknown {
  if (error instanceof Anthropic.APIConnectionError) return new AppError("unavailable", "Claude could not be reached", { cause: error });
  if (!(error instanceof Anthropic.APIError)) return error;
  const type = error.type ?? "";
  const status = (error.status as number | undefined) ?? STREAM_STATUS[type] ?? 500;
  return providerError("Claude", status, type, retryAfterOf(error.headers as Headers | undefined, now));
}
