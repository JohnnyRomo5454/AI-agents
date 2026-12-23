/** Calls without a phone: a script says what the caller does, and a model speaks through the gateway as the platform would do it. */
import type { ManualClock } from "@ai-agents/core";
import type { ModelMessage, ModelProvider, ModelTool, RawRequest, ToolCall, TranscriptTurn, VoiceEvent, VoiceToolReply } from "@ai-agents/contracts";
import type { FakeVoicePlatform } from "./fake-platform.ts";

export type CallerStep =
  | {
      say: string;
      /** What the transcription understood, when it was another thing: "Laura" → "Lora". */
      heardAs?: string;
      /** They start to speak when the agent has said this many words of the last thing. */
      interruptsAfterWords?: number;
      /** Seconds before speaking. Default: 1. */
      after?: number;
    }
  | { silence: number }
  | { hangUp: true };

/** What the platform does wrong with a request. */
export interface Fault {
  /** The number of the request in the call, from 1. */
  request: number;
  /**
   * - `twice`: it arrives two times at once
   * - `again`: its answer was lost, so it is sent again
   * - `hang_up_before`: the caller hangs up, and the end arrives before the request
   * - `hang_up_during`: the caller hangs up while it runs
   */
  does: "twice" | "again" | "hang_up_before" | "hang_up_during";
}

export interface CallScript {
  callId: string;
  from: string;
  to: string;
  greeting: string;
  steps: readonly CallerStep[];
  faults?: readonly Fault[];
}

/** What happens in a call, as it happens. */
export type CallMoment =
  | { type: "started"; atSeconds: number; from: string }
  | { type: "agent"; atSeconds: number; text: string; seconds: number; wasCut: boolean }
  | { type: "caller"; atSeconds: number; text: string; heardAs?: string; seconds: number }
  | { type: "silence"; atSeconds: number; seconds: number }
  | { type: "tool"; atSeconds: number; call: ToolCall }
  | { type: "reply"; atSeconds: number; tool: string; reply: VoiceToolReply; copies: number }
  | { type: "ended"; atSeconds: number; endedBy: "caller" | "agent" | "transfer"; transferTo?: string };

export interface SimulatorDeps {
  platform: FakeVoicePlatform;
  /** Where the platform sends its webhooks. */
  receive: (request: RawRequest) => Promise<unknown>;
  /** The model of the platform. It is not the one of the engine. */
  model: ModelProvider;
  systemPrompt: string;
  tools: ModelTool[];
  clock: ManualClock;
}

const WORDS_PER_SECOND = 2.6;
const TOOL_SECONDS = 0.6;
/** What the platform tells its model when nobody speaks. */
export const SILENCE = "(silence)";
/** A model that asks for tools without end. */
const MAX_STEPS = 8;

const wordsOf = (text: string): string[] => text.split(/\s+/).filter((word) => word !== "");
const secondsOf = (text: string): number => Math.max(0.6, Math.round((wordsOf(text).length / WORDS_PER_SECOND) * 10) / 10);

/** Plays one call. Yields each thing after it happened, so whoever shows it can wait what it lasted. */
export async function* simulateCall(deps: SimulatorDeps, script: CallScript): AsyncGenerator<CallMoment, void, undefined> {
  const { platform, receive, model, systemPrompt, tools, clock } = deps;
  const { callId, from, to, greeting, steps, faults = [] } = script;
  const startedAt = clock.now().getTime();
  const transcript: TranscriptTurn[] = [];
  const messages: ModelMessage[] = [];
  let requests = 0;

  const now = (): number => Math.round((clock.now().getTime() - startedAt) / 100) / 10;
  const pass = (seconds: number): void => clock.advance(Math.round(seconds * 1000));
  const send = (event: VoiceEvent): Promise<unknown> => receive(platform.signed(event));
  const ended = (endedBy: "caller" | "agent" | "transfer"): VoiceEvent => ({ type: "call_ended", callId, at: clock.now().toISOString(), endedBy, transcript: structuredClone(transcript), durationSeconds: Math.round(now()) });

  function* speak(text: string, next: CallerStep | undefined): Generator<CallMoment, void, undefined> {
    const words = wordsOf(text);
    const cut = next !== undefined && "say" in next ? next.interruptsAfterWords : undefined;
    const heard = cut === undefined || cut >= words.length ? words : words.slice(0, cut);
    const wasCut = heard.length < words.length;
    const said = heard.join(" ");
    const moment: CallMoment = { type: "agent", atSeconds: now(), text: said, seconds: secondsOf(said), wasCut };
    if (said !== "") transcript.push({ speaker: "agent", text: said, atSeconds: moment.atSeconds });
    // Its model knows what was heard, and not what it wanted to say.
    messages.push({ role: "assistant", text: wasCut ? `${said}…` : said, toolCalls: [] });
    pass(moment.seconds);
    yield moment;
  }

  yield { type: "started", atSeconds: 0, from };
  await send({ type: "call_started", callId, from, to, at: clock.now().toISOString() });
  yield* speak(greeting, steps[0]);

  for (const [index, step] of steps.entries()) {
    const next = steps[index + 1];
    if ("hangUp" in step) break;
    if ("silence" in step) {
      yield { type: "silence", atSeconds: now(), seconds: step.silence };
      pass(step.silence);
      messages.push({ role: "user", parts: [{ type: "text", text: SILENCE }] });
    } else {
      if (step.interruptsAfterWords === undefined) pass(step.after ?? 1);
      const heard = step.heardAs ?? step.say;
      const moment: CallMoment = { type: "caller", atSeconds: now(), text: step.say, seconds: secondsOf(step.say), ...(heard === step.say ? {} : { heardAs: heard }) };
      transcript.push({ speaker: "caller", text: heard, atSeconds: moment.atSeconds });
      messages.push({ role: "user", parts: [{ type: "text", text: heard }] });
      pass(moment.seconds);
      yield moment;
    }

    for (let count = 0; count < MAX_STEPS; count++) {
      let text = "";
      const calls: ToolCall[] = [];
      const request = { system: systemPrompt, messages: structuredClone(messages), tools, maxOutputTokens: 500, tier: "smart" as const };
      for await (const event of model.stream(request, new AbortController().signal)) {
        if (event.type === "text") text += event.delta;
        if (event.type === "tool_call") calls.push(event.call);
      }
      if (calls.length === 0) {
        yield* speak(text, next);
        break;
      }
      const replies: { call: ToolCall; reply: VoiceToolReply }[] = [];
      for (const call of calls) {
        const toolCallId = `${callId}-tool-${++requests}`;
        const fault = faults.find((one) => one.request === requests)?.does;
        const event: VoiceEvent = { type: "tool_requested", callId, toolCallId, tool: call.name, input: call.input, transcript: structuredClone(transcript) };
        yield { type: "tool", atSeconds: now(), call };
        if (fault === "hang_up_before" || fault === "hang_up_during") {
          yield { type: "ended", atSeconds: now(), endedBy: "caller" };
          if (fault === "hang_up_before") {
            await send(ended("caller"));
            await send(event);
          } else await Promise.all([send(event), send(ended("caller"))]);
          return;
        }
        const answers = await Promise.all((fault === "twice" ? [event, event] : [event]).map(send));
        if (fault === "again") answers.push(await send(event));
        pass(TOOL_SECONDS);
        const reply = (answers.at(-1) as { results: VoiceToolReply[] }).results[0];
        if (reply === undefined) throw new Error("The gateway did not answer a request");
        yield { type: "reply", atSeconds: now(), tool: call.name, reply, copies: answers.length };
        replies.push({ call, reply });
      }
      messages.push({ role: "assistant", text, toolCalls: calls });
      messages.push({ role: "tool", results: replies.map(({ call, reply }) => ({ callId: call.id, ok: true, content: JSON.stringify({ speech: reply.speech, data: reply.data }) })) });

      const last = replies.findLast(({ reply }) => reply.transferTo !== undefined || reply.endCall === true)?.reply;
      if (last === undefined) continue;
      yield* speak(last.speech, undefined);
      const endedBy = last.transferTo === undefined ? "agent" : "transfer";
      yield { type: "ended", atSeconds: now(), endedBy, ...(last.transferTo === undefined ? {} : { transferTo: last.transferTo }) };
      await send(ended(endedBy));
      return;
    }
  }
  yield { type: "ended", atSeconds: now(), endedBy: "caller" };
  await send(ended("caller"));
}
