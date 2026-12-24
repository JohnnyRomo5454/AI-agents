import {
  AppError,
  type ModelEvent,
  type ModelProvider,
  type ModelRequest,
  type TokenUsage,
  type ToolCall,
} from "@ai-agents/contracts";
import { guardStream } from "../stream.ts";
import { obey, type Fall } from "./obedient.ts";
import { applyRules, type MockRules } from "./rules.ts";
import type { ScriptedStep } from "./script.ts";

const MODEL = "mock-1";

/** The usual rough estimate: four characters per token. */
const tokensIn = (text: string): number => Math.ceil(text.length / 4);

const estimateInput = ({ system, messages, tools = [] }: ModelRequest): number =>
  tokensIn(system) + tokensIn(JSON.stringify(messages)) + tokensIn(JSON.stringify(tools));

/** In pieces, word by word, like a real answer arrives. Joined again they give the same text. */
const pieces = (text: string): string[] => text.split(/(?<=\s)(?=\S)/).filter((piece) => piece !== "");

const waitForAbort = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });

/** A model without a network. It proves that the code around it works; it says nothing about the quality of a real model. */
export class MockModel implements ModelProvider {
  readonly name = "mock";
  /** Copy of every request received, for the checks of a test. */
  readonly requests: ModelRequest[] = [];
  readonly #next: (request: ModelRequest) => ScriptedStep;
  readonly #idleTimeoutMs: number | undefined;
  #calls = 0;

  private constructor(next: (request: ModelRequest) => ScriptedStep, idleTimeoutMs?: number) {
    this.#next = next;
    this.#idleTimeoutMs = idleTimeoutMs;
  }

  /** Does exactly what the test says, one step per request. A request beyond the last step is an error. */
  static script(steps: readonly ScriptedStep[], options: { idleTimeoutMs?: number } = {}): MockModel {
    let position = 0;
    return new MockModel(() => {
      const step = steps[position++];
      if (step === undefined) {
        throw new AppError("internal", `The script has ${steps.length} steps and the model was called ${position} times`);
      }
      return step;
    }, options.idleTimeoutMs);
  }

  /** Recognizes what the person wants, in English and Spanish, and answers with what the tools return. For demos. */
  static rules(rules: MockRules): MockModel {
    return new MockModel((request) => withinLimit(applyRules(rules, request), request.maxOutputTokens));
  }

  /** The worst case: it does what an attacker wants. To prove that the code around it prevents the damage. */
  static obedient(fall: Fall): MockModel {
    return new MockModel(obey(fall));
  }

  stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    return guardStream((connection) => this.#play(request, connection), {
      signal,
      ...(this.#idleTimeoutMs === undefined ? {} : { idleTimeoutMs: this.#idleTimeoutMs }),
    });
  }

  async *#play(request: ModelRequest, connection: AbortSignal): AsyncGenerator<ModelEvent, void, undefined> {
    this.requests.push(structuredClone(request));
    const step = this.#next(request);

    if ("fails" in step) {
      yield* textEvents(step.after ?? "");
      throw step.fails;
    }
    if ("cut" in step) return yield* textEvents(step.cut);
    if ("hangs" in step) {
      yield* textEvents(step.hangs);
      return waitForAbort(connection);
    }

    const text = step.text ?? "";
    const calls = (step.calls ?? []).map(
      ({ id, name, input, signature }): ToolCall => ({ id: id ?? `call_${++this.#calls}`, name, input: structuredClone(input), ...(signature === undefined ? {} : { signature }) }),
    );
    yield* textEvents(text);
    for (const call of calls) yield { type: "tool_call", call };

    const usage: TokenUsage = {
      inputTokens: estimateInput(request),
      outputTokens: tokensIn(text) + calls.reduce((total, call) => total + tokensIn(JSON.stringify(call)), 0),
      cachedInputTokens: 0,
      ...step.usage,
    };
    yield { type: "done", reason: step.reason ?? (calls.length > 0 ? "tool_calls" : "end"), usage, model: MODEL };
  }
}

function* textEvents(text: string): Generator<ModelEvent, void, undefined> {
  for (const delta of pieces(text)) yield { type: "text", delta };
}

function withinLimit(step: ScriptedStep, maxOutputTokens: number): ScriptedStep {
  if (!("text" in step) || step.text === undefined || tokensIn(step.text) <= maxOutputTokens) return step;
  return { ...step, text: step.text.slice(0, maxOutputTokens * 4), reason: "max_tokens" };
}
