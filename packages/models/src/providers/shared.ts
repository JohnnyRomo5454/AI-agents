import { AppError, type ModelMessage, type ModelRequest, type ToolOutcome } from "@ai-agents/contracts";
import { HttpError, parseRetryAfter } from "@ai-agents/core";

/**
 * A provider said no. Only its status and its short error code go out, never its text: it can repeat what was sent.
 * `toAppError` turns it into the right code, and `retry` finds the wait that the provider asked for.
 */
export function providerError(provider: string, status: number, code: string, retryAfterMs?: number, cause?: unknown): HttpError {
  const safe = /^[\w.-]{1,64}$/.test(code) ? ` (${code})` : "";
  return new HttpError(status, `${provider} answered HTTP ${status}${safe}`, { retryAfterMs, cause });
}

/** `retry-after-ms` when the provider sends it, and the standard header otherwise. */
export function retryAfterOf(headers: Headers | undefined, now: Date): number | undefined {
  const milliseconds = headers?.get("retry-after-ms")?.trim();
  if (milliseconds && /^\d+$/.test(milliseconds)) return Number(milliseconds);
  return parseRetryAfter(headers?.get("retry-after"), now);
}

/**
 * Arguments of a tool call as the model wrote them. Text that is not JSON goes through as it is:
 * the engine validates every input and tells the model what was wrong.
 */
export function parseArguments(text: string): unknown {
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** For providers that only accept an object as the input of a call that goes back to them. */
export const asObject = (input: unknown): Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {};

/** An empty result is refused by some providers. */
export const contentOf = ({ content }: ToolOutcome): string => (content === "" ? "(no content)" : content);

/** Results in the order of the calls that they answer, for providers that match them by position. */
export function inCallOrder(messages: readonly ModelMessage[]): ModelMessage[] {
  let order: string[] = [];
  return messages.map((message) => {
    if (message.role === "assistant") order = message.toolCalls.map(({ id }) => id);
    if (message.role !== "tool") return message;
    const place = ({ callId }: ToolOutcome): number => (order.includes(callId) ? order.indexOf(callId) : order.length);
    return { role: "tool", results: message.results.toSorted((a, b) => place(a) - place(b)) };
  });
}

export interface SizeLimits {
  /** Characters of base64. */
  image: number;
  pdf: number;
  /** All the files and texts of one request together. */
  request: number;
}

const MB = 1024 * 1024;

export const megabytes = (count: number): number => count * MB;

/** Fails before sending what the provider would refuse, with a message that says which limit it is. */
export function assertSize(provider: string, request: ModelRequest, limits: SizeLimits): void {
  let total = request.system.length;
  for (const message of request.messages) {
    if (message.role === "assistant") total += message.text.length;
    if (message.role === "tool") total += message.results.reduce((sum, { content }) => sum + content.length, 0);
    if (message.role !== "user") continue;
    for (const part of message.parts) {
      if (part.type === "text") {
        total += part.text.length;
        continue;
      }
      const limit = part.mediaType === "application/pdf" ? limits.pdf : limits.image;
      if (part.base64.length > limit) {
        throw new AppError("invalid_input", `A ${part.mediaType} file is larger than ${provider} accepts (${Math.floor(limit / MB)} MB)`);
      }
      total += part.base64.length;
    }
  }
  if (total > limits.request) {
    throw new AppError("invalid_input", `The request is larger than ${provider} accepts (${Math.floor(limits.request / MB)} MB)`);
  }
}

/** Data that a provider sends and cannot be read is the provider failing, not the caller. */
export function read<Output>(provider: string, schema: { safeParse: (value: unknown) => { success: true; data: Output } | { success: false } }, data: unknown): Output {
  const parsed = schema.safeParse(data);
  if (parsed.success) return parsed.data;
  throw new AppError("unavailable", `${provider} answered in a shape that cannot be read`);
}

export function readJson(provider: string, text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AppError("unavailable", `${provider} answered in a shape that cannot be read`);
  }
}

/**
 * A dated or numbered snapshot of the model that was asked for is that model, and has its price.
 * Anything else goes out as it came.
 */
export function namedModel(served: string | undefined, asked: string): string {
  if (served === undefined) return asked;
  const rest = served.startsWith(asked) ? served.slice(asked.length) : served;
  return /^-(\d{3}|\d{8}|\d{4}-\d{2}-\d{2})$/.test(rest) ? asked : served;
}
