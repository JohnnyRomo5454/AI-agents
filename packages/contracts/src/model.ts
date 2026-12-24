/** The only door to a language or embedding model. */

export interface TextPart {
  type: "text";
  text: string;
}

export interface FilePart {
  type: "file";
  mediaType: "image/png" | "image/jpeg" | "image/webp" | "application/pdf";
  base64: string;
}

export interface ToolCall {
  /** Given by the model. Links the call with its result. */
  id: string;
  name: string;
  /** Raw arguments. The engine validates them before running anything. */
  input: unknown;
  /** Opaque value of the provider. It must go back with the call, unchanged; some providers refuse the call without it. */
  signature?: string;
}

export interface ToolOutcome {
  callId: string;
  ok: boolean;
  /** What the model reads. Already cut to the size limit. */
  content: string;
}

export type ModelMessage =
  | { role: "user"; parts: (TextPart | FilePart)[] }
  | { role: "assistant"; text: string; toolCalls: ToolCall[] }
  | { role: "tool"; results: ToolOutcome[] };

export interface ModelTool {
  name: string;
  description: string;
  /** JSON Schema, generated from the Zod schema of the tool. */
  inputSchema: Record<string, unknown>;
}

export interface ModelRequest {
  /** Trusted instructions. Never contains text written by a customer or taken from a document. */
  system: string;
  messages: ModelMessage[];
  tools?: ModelTool[];
  /** When present the answer must be JSON that matches this schema. */
  outputSchema?: { name: string; schema: Record<string, unknown> };
  maxOutputTokens: number;
  /** "fast" for routing and classification, "smart" for answers. The adapter maps each one to a model. */
  tier: "fast" | "smart";
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  /** Part of `inputTokens` read from the provider cache. */
  cachedInputTokens: number;
  /** Part of `inputTokens` written to the provider cache, which some providers charge more for. */
  cacheWriteTokens?: number;
}

export type ModelEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; call: ToolCall }
  | { type: "done"; reason: "end" | "tool_calls" | "max_tokens" | "refused"; usage: TokenUsage; model: string };

export interface ModelProvider {
  /** "mock", "claude", "openai", "gemini". */
  readonly name: string;
  /** Always ends with one `done` event, or throws `AppError`. Must stop when `signal` aborts. */
  stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent>;
}

export interface EmbeddingResult {
  /** Same order as the input. */
  vectors: number[][];
  /** What the provider charges for. */
  inputTokens: number;
}

export interface EmbeddingProvider {
  readonly name: string;
  /** Saved next to every vector. Vectors from different models are never compared. */
  readonly model: string;
  readonly dimensions: number;
  embed(texts: readonly string[], purpose: "document" | "query"): Promise<EmbeddingResult>;
}

/** USD per million tokens. */
export interface TokenRates {
  input: number;
  cachedInput: number;
  output: number;
  /** For tokens written to the cache. Without it they cost the same as new input. */
  cacheWrite?: number;
}

/** Lives in configuration, never in code. */
export interface ModelPrice extends TokenRates {
  /** Some models charge every token of a request at other rates when its input is longer than a threshold. */
  longPrompt?: TokenRates & { overInputTokens: number };
}
