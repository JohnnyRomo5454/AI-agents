import assert from "node:assert/strict";
import { AppError, type ModelEvent, type ModelProvider, type ModelRequest } from "@ai-agents/contracts";

/**
 * What the provider under test must be ready to live through. A real adapter plays each one from a recorded answer.
 * - `text`: answers with some text, in more than one piece
 * - `tool_call`: asks for `find_slots` once
 * - `two_tool_calls`: asks for `find_slots` twice in the same step
 * - `structured`: answers `contractRequests.structured` with JSON of its schema
 * - `cached`: part of the input was read from the cache
 * - `max_tokens`: the answer did not fit
 * - `refused`: the model declined to answer
 * - `cut`: the connection closes after some text
 * - `hangs`: some text, and then silence without closing
 * - `rate_limited`: HTTP 429
 * - `unavailable`: HTTP 5xx or no connection
 * - `unauthorized`: the key is not valid
 */
export type ModelScenario =
  | "text"
  | "tool_call"
  | "two_tool_calls"
  | "structured"
  | "cached"
  | "max_tokens"
  | "refused"
  | "cut"
  | "hangs"
  | "rate_limited"
  | "unavailable"
  | "unauthorized";

/** A new provider, ready to play the scenario in every request it receives. */
export type CreateModel = (scenario: ModelScenario) => ModelProvider | Promise<ModelProvider>;

export interface ContractCase<Create> {
  name: string;
  check: (create: Create) => Promise<void>;
}

const base: ModelRequest = {
  system: "You are the AI assistant of Bright Home, an invented cleaning company.",
  messages: [{ role: "user", parts: [{ type: "text", text: "Can you come on Tuesday?" }] }],
  maxOutputTokens: 500,
  tier: "smart",
};

/** The exact requests that the contract sends, to record real answers for them. */
export const contractRequests = {
  text: base,
  tools: {
    ...base,
    tools: [
      {
        name: "find_slots",
        description: "Finds free slots on a day.",
        inputSchema: {
          type: "object",
          properties: { day: { type: "string" } },
          required: ["day"],
          additionalProperties: false,
        },
      },
    ],
  },
  structured: {
    ...base,
    outputSchema: {
      name: "visit_request",
      schema: {
        type: "object",
        properties: { day: { type: "string" } },
        required: ["day"],
        additionalProperties: false,
      },
    },
  },
} satisfies Record<string, ModelRequest>;

/** Something that must settle at once fails here instead of blocking the whole run. */
async function soon<T>(work: Promise<T>, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} is still waiting after 2 seconds`)), 2000);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

interface Outcome {
  events: ModelEvent[];
  error?: unknown;
}

async function play(
  model: ModelProvider,
  request: ModelRequest,
  options: { signal?: AbortSignal; onEvent?: (event: ModelEvent) => void } = {},
): Promise<Outcome> {
  const events: ModelEvent[] = [];
  const read = async (): Promise<Outcome> => {
    try {
      for await (const event of model.stream(request, options.signal ?? new AbortController().signal)) {
        events.push(event);
        options.onEvent?.(event);
      }
      return { events };
    } catch (error) {
      return { events, error };
    }
  };
  return soon(read(), "The stream");
}

const textOf = (events: readonly ModelEvent[]): string =>
  events.map((event) => (event.type === "text" ? event.delta : "")).join("");

type Done = Extract<ModelEvent, { type: "done" }>;

/** Checks what every answer that ends well has in common. */
function assertComplete({ events, error }: Outcome, reason: Done["reason"]): Done {
  assert.equal(error, undefined, `The stream failed: ${String(error)}`);
  assert.equal(events.filter(({ type }) => type === "done").length, 1, "There must be exactly one `done`");
  const done = events.at(-1);
  assert.ok(done?.type === "done", "`done` must be the last event");
  assert.equal(done.reason, reason);
  assert.notEqual(done.model, "", "`done` must name the exact model, or its price cannot be found");
  const { inputTokens, outputTokens, cachedInputTokens } = done.usage;
  for (const count of [inputTokens, outputTokens, cachedInputTokens]) {
    assert.ok(Number.isInteger(count) && count >= 0, "Token counts must be whole numbers from 0");
  }
  assert.ok(cachedInputTokens <= inputTokens, "Cached tokens are part of the input tokens");
  return done;
}

function assertFailed({ events, error }: Outcome, expected: { code?: string; retryable: boolean }): void {
  assert.ok(error instanceof AppError, `It must throw AppError, and it gave: ${String(error)}`);
  if (expected.code !== undefined) assert.equal(error.code, expected.code);
  assert.equal(error.retryable, expected.retryable, `retryable must be ${expected.retryable}`);
  assert.ok(!events.some(({ type }) => type === "done"), "An answer that failed must not say that it is done");
}

const callsIn = (events: readonly ModelEvent[]) =>
  events.flatMap((event) => (event.type === "tool_call" ? [event.call] : []));

export const modelProviderContract: readonly ContractCase<CreateModel>[] = [
  {
    name: "has a name",
    check: async (create) => assert.notEqual((await create("text")).name, ""),
  },
  {
    name: "sends the text in pieces and ends with one `done`",
    check: async (create) => {
      const outcome = await play(await create("text"), contractRequests.text);
      assertComplete(outcome, "end");
      const pieces = outcome.events.filter(({ type }) => type === "text");
      assert.ok(pieces.length > 1, "The text must arrive in several pieces");
      assert.notEqual(textOf(outcome.events).trim(), "");
    },
  },
  {
    name: "asks for a tool with an id, a known name and parsed arguments",
    check: async (create) => {
      const outcome = await play(await create("tool_call"), contractRequests.tools);
      assertComplete(outcome, "tool_calls");
      const [call, ...others] = callsIn(outcome.events);
      assert.equal(others.length, 0);
      assert.ok(call !== undefined && call.id !== "", "The call needs an id");
      assert.equal(call.name, "find_slots");
      assert.ok(typeof call.input === "object" && call.input !== null, "The arguments must be parsed, not JSON text");
    },
  },
  {
    name: "gives different ids to two calls of the same step",
    check: async (create) => {
      const outcome = await play(await create("two_tool_calls"), contractRequests.tools);
      assertComplete(outcome, "tool_calls");
      const ids = callsIn(outcome.events).map(({ id }) => id);
      assert.equal(ids.length, 2);
      assert.equal(new Set(ids).size, 2, "Each call needs its own id");
    },
  },
  {
    name: "answers with JSON when there is an output schema",
    check: async (create) => {
      const outcome = await play(await create("structured"), contractRequests.structured);
      assertComplete(outcome, "end");
      const answer = JSON.parse(textOf(outcome.events)) as Record<string, unknown>;
      assert.equal(typeof answer.day, "string");
    },
  },
  {
    name: "counts cached tokens inside the input tokens",
    check: async (create) => {
      const { usage } = assertComplete(await play(await create("cached"), contractRequests.text), "end");
      assert.ok(usage.cachedInputTokens > 0, "The cached tokens are missing");
    },
  },
  {
    name: "says when the answer did not fit",
    check: async (create) => void assertComplete(await play(await create("max_tokens"), contractRequests.text), "max_tokens"),
  },
  {
    name: "says when the model refused",
    check: async (create) => void assertComplete(await play(await create("refused"), contractRequests.text), "refused"),
  },
  {
    name: "fails when the connection is cut halfway, instead of giving half an answer as good",
    check: async (create) => {
      const outcome = await play(await create("cut"), contractRequests.text);
      assert.notEqual(textOf(outcome.events), "", "This scenario must send some text before the cut");
      assertFailed(outcome, { retryable: true });
    },
  },
  {
    name: "says that it is worth trying again when there are too many requests",
    check: async (create) =>
      assertFailed(await play(await create("rate_limited"), contractRequests.text), { code: "rate_limited", retryable: true }),
  },
  {
    name: "says that it is worth trying again when the provider is down",
    check: async (create) =>
      assertFailed(await play(await create("unavailable"), contractRequests.text), { code: "unavailable", retryable: true }),
  },
  {
    name: "does not suggest trying again with a bad key",
    check: async (create) =>
      assertFailed(await play(await create("unauthorized"), contractRequests.text), { code: "unauthorized", retryable: false }),
  },
  {
    name: "stops at once when the signal aborts, even in the middle of a silence",
    check: async (create) => {
      const controller = new AbortController();
      const outcome = await play(await create("hangs"), contractRequests.text, {
        signal: controller.signal,
        onEvent: () => controller.abort(),
      });
      assert.equal(outcome.events.length, 1, "No event may arrive after the abort");
      assertFailed(outcome, { retryable: false });
    },
  },
  {
    name: "does not start with a signal that is already aborted",
    check: async (create) => {
      const outcome = await play(await create("text"), contractRequests.text, { signal: AbortSignal.abort() });
      assert.equal(outcome.events.length, 0);
      assertFailed(outcome, { retryable: false });
    },
  },
  {
    name: "lets the reader leave early without getting stuck",
    check: async (create) => {
      const model = await create("hangs");
      const leave = async (): Promise<void> => {
        for await (const _ of model.stream(contractRequests.text, new AbortController().signal)) break;
      };
      await soon(leave(), "Leaving early");
    },
  },
  {
    name: "does not mix two answers at the same time",
    check: async (create) => {
      const model = await create("text");
      const alone = await play(model, contractRequests.text);
      const together = await Promise.all([play(model, contractRequests.text), play(model, contractRequests.text)]);
      for (const outcome of together) {
        assertComplete(outcome, "end");
        assert.equal(textOf(outcome.events), textOf(alone.events));
      }
    },
  },
];
