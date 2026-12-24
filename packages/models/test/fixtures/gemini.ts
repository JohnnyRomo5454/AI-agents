import type { ModelScenario } from "../../src/testing/index.ts";
import { events, type Fixture } from "./serve.ts";

/** The documentation could not be opened: built by hand from the types of the official package. The content is invented. */
export const GEMINI_SOURCE = "[VERIFICAR] Built from GenerateContentResponse of the official package: https://www.npmjs.com/package/@google/genai/v/3.12.0";

export interface Call {
  id?: string;
  name: string;
  args: unknown;
  signature?: string;
}

export interface Answer {
  text?: readonly string[];
  thought?: string;
  calls?: readonly Call[];
  finish?: string;
  input?: number;
  cached?: number;
  model?: string;
}

const chunk = (parts: unknown[], extra: Record<string, unknown> = {}) => ({
  candidates: [{ content: { role: "model", parts }, index: 0, ...extra }],
  modelVersion: "gemini-3.8-flash",
});

const callPart = ({ id, name, args, signature }: Call) => ({
  functionCall: { ...(id === undefined ? {} : { id }), name, args },
  ...(signature === undefined ? {} : { thoughtSignature: signature }),
});

const body = ({ text = [], thought, calls = [] }: Answer) => [
  ...(thought === undefined ? [] : [chunk([{ text: thought, thought: true }])]),
  ...text.map((piece) => chunk([{ text: piece }])),
  ...(calls.length === 0 ? [] : [chunk(calls.map(callPart))]),
];

const closing = ({ finish = "STOP", input = 40, cached = 0, model }: Answer) => ({
  ...chunk([], { finishReason: finish }),
  ...(model === undefined ? {} : { modelVersion: model }),
  usageMetadata: { promptTokenCount: input, cachedContentTokenCount: cached, candidatesTokenCount: 10, thoughtsTokenCount: 2 },
});

export const answer = (given: Answer): string => events(...body(given), closing(given));

export const unfinished = (given: Answer): string => events(...body(given));

export const failure = (status: number, name: string, headers: Record<string, string> = {}, details: unknown[] = []): Fixture => ({
  source: GEMINI_SOURCE,
  status,
  headers,
  body: JSON.stringify({ error: { code: status, status: name, message: "Invented message of the provider", details } }),
});

const text = ["Yes, we can ", "come on ", "Tuesday."];
const slots = (day: string, extra: Partial<Call> = {}): Call => ({ name: "find_slots", args: { day }, ...extra });
const fixture = (content: string, then?: Fixture["then"]): Fixture => ({ source: GEMINI_SOURCE, body: content, ...(then === undefined ? {} : { then }) });

export const geminiScenarios: Record<ModelScenario, Fixture> = {
  text: fixture(answer({ text })),
  tool_call: fixture(answer({ calls: [slots("tuesday", { signature: "c2lnbmF0dXJl" })] })),
  two_tool_calls: fixture(answer({ calls: [slots("tuesday", { signature: "c2lnbmF0dXJl" }), slots("monday")] })),
  structured: fixture(answer({ text: ['{"day":', '"tuesday"}'] })),
  cached: fixture(answer({ text, input: 100, cached: 80 })),
  max_tokens: fixture(answer({ text: ["Yes, we"], finish: "MAX_TOKENS" })),
  refused: fixture(answer({ finish: "SAFETY" })),
  cut: fixture(unfinished({ text: ["Yes, we"] }), "close"),
  hangs: fixture(unfinished({ text: ["Yes, we"] }), "hang"),
  rate_limited: failure(429, "RESOURCE_EXHAUSTED", {}, [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "7s" }]),
  unavailable: failure(503, "UNAVAILABLE"),
  unauthorized: failure(401, "UNAUTHENTICATED"),
};

const EMBEDDINGS_SOURCE = "[VERIFICAR] Built from BatchEmbedContentsResponse of the official package: https://www.npmjs.com/package/@google/genai/v/3.12.0";

export const vectorsOf = (vectors: number[][], tokens?: number): Fixture => ({
  source: EMBEDDINGS_SOURCE,
  body: JSON.stringify({
    embeddings: vectors.map((values) => ({ values })),
    ...(tokens === undefined ? {} : { usageMetadata: { promptTokenCount: tokens } }),
  }),
});
