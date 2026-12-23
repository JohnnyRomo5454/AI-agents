import type { ModelMessage, ToolCall } from "@ai-agents/contracts";
import { cleanText } from "@ai-agents/core";

/** Prepares the history for the model: complete, in a valid order, and short enough. */

const LOST_RESULT =
  "There is no record of how this ended. It may or may not have been done. Do not repeat it and do not say that it is done.";

export interface RepairedHistory {
  messages: ModelMessage[];
  /** Calls at the very end that never got a result: the process probably died while they were running. */
  unfinished: ToolCall[];
}

/**
 * Providers reject a call without its result, a result without its call and two answers in a row.
 * A stored history can have all three: processes die and deliveries repeat.
 */
export function repairHistory(history: readonly ModelMessage[]): RepairedHistory {
  const messages: ModelMessage[] = [];
  let open: ToolCall[] = [];
  let unfinished: ToolCall[] = [];

  const closeOpenCalls = (): void => {
    if (open.length > 0) {
      const lost = open.map(({ id }) => ({ callId: id, ok: false, content: LOST_RESULT }));
      const last = messages.at(-1);
      if (last?.role === "tool") last.results.push(...lost);
      else messages.push({ role: "tool", results: lost });
    }
    unfinished = open;
    open = [];
  };

  for (const message of history) {
    if (message.role === "tool") {
      const results = message.results.filter(({ callId }) => open.some(({ id }) => id === callId));
      const unique = results.filter(({ callId }, index) => results.findIndex((other) => other.callId === callId) === index);
      if (unique.length === 0) continue;
      open = open.filter(({ id }) => !unique.some(({ callId }) => callId === id));
      const last = messages.at(-1);
      if (last?.role === "tool") last.results.push(...unique);
      else messages.push({ role: "tool", results: [...unique] });
      continue;
    }
    closeOpenCalls();
    if (message.role === "assistant") open = [...message.toolCalls];
    append(messages, message);
  }
  closeOpenCalls();
  return { messages, unfinished };
}

/** Joins the message with the last one when both are of the assistant and nothing happened in between. */
export function append(messages: ModelMessage[], message: ModelMessage): void {
  const last = messages.at(-1);
  if (message.role === "assistant" && last?.role === "assistant" && last.toolCalls.length === 0) {
    const text = [last.text, message.text].filter((part) => part !== "").join("\n\n");
    messages[messages.length - 1] = { role: "assistant", text, toolCalls: message.toolCalls };
    return;
  }
  messages.push(message);
}

/** From a customer message to the next one. Calls and results always stay in the same turn. */
export function splitTurns(messages: readonly ModelMessage[]): ModelMessage[][] {
  const turns: ModelMessage[][] = [];
  for (const message of messages) {
    if (message.role === "user" || turns.length === 0) turns.push([message]);
    else turns.at(-1)?.push(message);
  }
  return turns;
}

export const textOf = (message: ModelMessage): string => {
  if (message.role === "assistant") return message.text;
  if (message.role === "tool") return "";
  return message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
};

const shorten = (text: string, length: number): string => (text.length <= length ? text : `${text.slice(0, length - 1)}…`);

const DIGEST_LINES = 40;

/** What was said and which tools were used, one short line each. Made by code: free, and always the same. */
export function digest(messages: readonly ModelMessage[]): string {
  const lines = messages.flatMap((message) => {
    const text = shorten(cleanText(textOf(message)), 200);
    if (message.role === "user") return [`Customer: ${text}`];
    if (message.role === "tool") return [];
    const tools = message.toolCalls.map(({ name }) => `Used the tool ${name}`);
    return text === "" ? tools : [`Assistant: ${text}`, ...tools];
  });
  const hidden = lines.length - DIGEST_LINES;
  return (hidden > 0 ? [`(${hidden} older lines not shown)`, ...lines.slice(-DIGEST_LINES)] : lines).join("\n");
}

const sizeOf = (messages: readonly ModelMessage[]): number => JSON.stringify(messages).length;

/**
 * Keeps the latest turns whole while they fit in `maxChars`, and turns the older ones into a summary.
 * The summary carries words of the customer, so it travels as a message and never as an instruction.
 */
export async function fitHistory(
  messages: readonly ModelMessage[],
  maxChars: number,
  summarize: (messages: readonly ModelMessage[]) => string | Promise<string> = digest,
): Promise<ModelMessage[]> {
  const turns = splitTurns(messages);
  let start = turns.length;
  let size = 0;
  while (start > 0) {
    size += sizeOf(turns[start - 1] ?? []);
    if (size > maxChars) break;
    start--;
  }
  if (start === 0) return [...messages];

  const summary = await summarize(turns.slice(0, start).flat());
  const note = { type: "text", text: `[Summary of the earlier conversation]\n${summary}` } as const;
  const [first, ...rest] = turns.slice(start).flat();
  if (first === undefined) return [{ role: "user", parts: [note] }];
  if (first.role !== "user") return [{ role: "user", parts: [note] }, first, ...rest];
  return [{ role: "user", parts: [note, ...first.parts] }, ...rest];
}
