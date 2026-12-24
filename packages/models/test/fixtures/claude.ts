import type { ModelScenario } from "../../src/testing/index.ts";
import { events, type Fixture } from "./serve.ts";

/** Event names, order and fields are those of the documentation. The content is invented for the tests. */
export const STREAMING = "Shape from https://platform.claude.com/docs/en/build-with-claude/streaming";
const ERRORS = "Shape from https://platform.claude.com/docs/en/api/errors";
const REFUSALS = "Shape from https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback";
const FALLBACK = "Shape from https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/server-side-fallback/responses";

export interface Block {
  text?: readonly string[];
  call?: { id: string; name: string; json: readonly string[] };
  fallback?: { from: string; to: string };
}

export interface Message {
  model?: string;
  blocks?: readonly Block[];
  stop?: string;
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  iterations?: readonly Record<string, unknown>[];
}

const startOf = ({ model = "claude-opus-5-6", input = 40, cacheRead = 0, cacheWrite = 0 }: Message) =>
  [
    "message_start",
    {
      type: "message_start",
      message: {
        id: "msg_test",
        type: "message",
        role: "assistant",
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: input, output_tokens: 1, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite },
      },
    },
  ] as const;

function blockEvents({ text, call, fallback }: Block, index: number): (readonly [string, unknown])[] {
  const start =
    fallback !== undefined
      ? { type: "fallback", from: { model: fallback.from }, to: { model: fallback.to }, trigger: { type: "refusal", category: "cyber" } }
      : call !== undefined
        ? { type: "tool_use", id: call.id, name: call.name, input: {} }
        : { type: "text", text: "" };
  const deltas = [
    ...(text ?? []).map((piece) => ({ type: "text_delta", text: piece })),
    ...(call?.json ?? []).map((partial_json) => ({ type: "input_json_delta", partial_json })),
  ];
  return [
    ["content_block_start", { type: "content_block_start", index, content_block: start }],
    ...deltas.map((delta): [string, unknown] => ["content_block_delta", { type: "content_block_delta", index, delta }]),
    ["content_block_stop", { type: "content_block_stop", index }],
  ];
}

const endOf = ({ stop = "end_turn", output = 12, iterations }: Message): (readonly [string, unknown])[] => [
  [
    "message_delta",
    {
      type: "message_delta",
      delta: { stop_reason: stop, stop_sequence: null },
      usage: { output_tokens: output, ...(iterations === undefined ? {} : { iterations }) },
    },
  ],
  ["message_stop", { type: "message_stop" }],
];

/** A whole answer of the streaming API. */
export const message = (answer: Message): string =>
  events(startOf(answer), ["ping", { type: "ping" }], ...(answer.blocks ?? []).flatMap(blockEvents), ...endOf(answer));

/** The same answer, stopped before its end. */
export const unfinished = (answer: Message): string => events(startOf(answer), ...(answer.blocks ?? []).flatMap(blockEvents));

export const failure = (status: number, type: string, headers: Record<string, string> = {}): Fixture => ({
  source: ERRORS,
  status,
  headers,
  body: JSON.stringify({ type: "error", error: { type, message: "Invented message of the provider" }, request_id: "req_test" }),
});

const text = { text: ["Yes, we can ", "come on ", "Tuesday."] };
const slots = (id: string, day: string): Block => ({ call: { id, name: "find_slots", json: ["", '{"day":', ` "${day}"}`] } });

export const claudeScenarios: Record<ModelScenario, Fixture> = {
  text: { source: STREAMING, body: message({ blocks: [text] }) },
  tool_call: { source: STREAMING, body: message({ blocks: [slots("toolu_01", "tuesday")], stop: "tool_use" }) },
  two_tool_calls: { source: STREAMING, body: message({ blocks: [slots("toolu_01", "tuesday"), slots("toolu_02", "monday")], stop: "tool_use" }) },
  structured: { source: STREAMING, body: message({ blocks: [{ text: ['{"day":', '"tuesday"}'] }] }) },
  cached: { source: STREAMING, body: message({ blocks: [text], input: 20, cacheRead: 80, cacheWrite: 10 }) },
  max_tokens: { source: STREAMING, body: message({ blocks: [{ text: ["Yes, we"] }], stop: "max_tokens" }) },
  refused: { source: REFUSALS, body: message({ stop: "refusal", output: 0 }) },
  cut: { source: STREAMING, body: unfinished({ blocks: [{ text: ["Yes, we"] }] }), then: "close" },
  hangs: { source: STREAMING, body: unfinished({ blocks: [{ text: ["Yes, we"] }] }), then: "hang" },
  rate_limited: failure(429, "rate_limit_error", { "retry-after": "7" }),
  unavailable: failure(529, "overloaded_error"),
  unauthorized: failure(401, "authentication_error"),
};

export const fallbackMidway: Fixture = {
  source: FALLBACK,
  body: message({
    blocks: [
      { text: ["Start with "] },
      slots("toolu_dropped", "monday"),
      { fallback: { from: "claude-opus-5-6", to: "claude-opus-4-8" } },
      { text: ["a safe answer."] },
    ],
    iterations: [
      { type: "message", model: "claude-opus-5-6", input_tokens: 500, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      { type: "fallback_message", model: "claude-opus-4-8", input_tokens: 400, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ],
  }),
};

export const streamError = (type: string): Fixture => ({
  source: STREAMING,
  body: unfinished({ blocks: [{ text: ["Yes, we"] }] }) + events(["error", { type: "error", error: { type, message: "Overloaded" } }]),
});
