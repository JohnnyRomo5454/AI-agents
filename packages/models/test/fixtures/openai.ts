import type { ModelScenario } from "../../src/testing/index.ts";
import { events, type Fixture } from "./serve.ts";

/** The documentation could not be opened: built by hand from the types of the official package. The content is invented. */
export const OPENAI_SOURCE = "[VERIFICAR] Built from resources/responses of the official package: https://www.npmjs.com/package/openai/v/7.82.1";

export interface Call {
  id: string;
  name: string;
  json: readonly string[];
}

export interface Answer {
  text?: readonly string[];
  calls?: readonly Call[];
  refusal?: string;
  incomplete?: "max_output_tokens" | "content_filter";
  input?: number;
  cached?: number;
  written?: number;
}

const response = ({ input = 40, cached = 0, written = 0, incomplete }: Answer) => ({
  id: "resp_test",
  model: "gpt-6.2-sol",
  usage: { input_tokens: input, output_tokens: 12, total_tokens: input + 12, input_tokens_details: { cached_tokens: cached, cache_write_tokens: written } },
  incomplete_details: incomplete === undefined ? null : { reason: incomplete },
  error: null,
});

/** The calls of one answer travel at the same time: their pieces are mixed, one of each in turn. */
function callEvents(calls: readonly Call[]): unknown[] {
  const item = ({ id, name }: Call, args: string) => ({ type: "function_call", id: `fc_${id}`, call_id: id, name, arguments: args });
  const longest = Math.max(0, ...calls.map(({ json }) => json.length));
  const deltas = Array.from({ length: longest }, (_, turn) =>
    calls.flatMap((call, index) =>
      call.json[turn] === undefined ? [] : [{ type: "response.function_call_arguments.delta", item_id: `fc_${call.id}`, output_index: index, delta: call.json[turn] }],
    ),
  ).flat();
  return [
    ...calls.map((call, index) => ({ type: "response.output_item.added", output_index: index, item: item(call, "") })),
    ...deltas,
    ...calls.map((call, index) => ({ type: "response.output_item.done", output_index: index, item: item(call, call.json.join("")) })),
  ];
}

const body = (answer: Answer): unknown[] => [
  { type: "response.created", response: response(answer) },
  ...(answer.text ?? []).map((delta) => ({ type: "response.output_text.delta", output_index: 0, content_index: 0, delta })),
  ...(answer.refusal === undefined ? [] : [{ type: "response.refusal.delta", output_index: 0, content_index: 0, delta: answer.refusal }]),
  ...callEvents(answer.calls ?? []),
];

const named = (list: unknown[]): string => events(...list.map((event) => [(event as { type: string }).type, event]));

export const answer = (given: Answer): string =>
  named([...body(given), { type: given.incomplete === undefined ? "response.completed" : "response.incomplete", response: response(given) }]);

export const unfinished = (given: Answer): string => named(body(given));

export const failure = (status: number, code: string, headers: Record<string, string> = {}): Fixture => ({
  source: OPENAI_SOURCE,
  status,
  headers,
  body: JSON.stringify({ error: { message: "Invented message of the provider", type: "test", code } }),
});

export const streamError = (event: Record<string, unknown>): Fixture => ({
  source: OPENAI_SOURCE,
  body: unfinished({ text: ["Yes, we"] }) + named([event]),
});

const text = ["Yes, we can ", "come on ", "Tuesday."];
const slots = (id: string, day: string): Call => ({ id, name: "find_slots", json: ["{", '"day":', ` "${day}"`, "}"] });
const fixture = (content: string, then?: Fixture["then"]): Fixture => ({ source: OPENAI_SOURCE, body: content, ...(then === undefined ? {} : { then }) });

export const openAiScenarios: Record<ModelScenario, Fixture> = {
  text: fixture(answer({ text })),
  tool_call: fixture(answer({ calls: [slots("call_1", "tuesday")] })),
  two_tool_calls: fixture(answer({ calls: [slots("call_1", "tuesday"), slots("call_2", "monday")] })),
  structured: fixture(answer({ text: ['{"day":', '"tuesday"}'] })),
  cached: fixture(answer({ text, input: 110, cached: 80, written: 10 })),
  max_tokens: fixture(answer({ text: ["Yes, we"], incomplete: "max_output_tokens" })),
  refused: fixture(answer({ refusal: "I cannot help with that." })),
  cut: fixture(unfinished({ text: ["Yes, we"] }), "close"),
  hangs: fixture(unfinished({ text: ["Yes, we"] }), "hang"),
  rate_limited: failure(429, "rate_limit_exceeded", { "retry-after": "7" }),
  unavailable: failure(503, "server_error"),
  unauthorized: failure(401, "invalid_api_key"),
};

const EMBEDDINGS_SOURCE = "[VERIFICAR] Built from resources/embeddings of the official package: https://www.npmjs.com/package/openai/v/7.82.1";

/** Non-streaming answer of the embeddings endpoint. */
export const vectorsOf = (vectors: number[][], tokens: number): Fixture => ({
  source: EMBEDDINGS_SOURCE,
  body: JSON.stringify({
    object: "list",
    // Out of order on purpose: the index is what says which is which.
    data: vectors.map((embedding, index) => ({ object: "embedding", index, embedding })).toReversed(),
    model: "text-embedding-3-small",
    usage: { prompt_tokens: tokens, total_tokens: tokens },
  }),
});
