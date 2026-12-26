/**
 * A call that was written beforehand, delivered as Retell delivers it. What the caller says and what the model of the
 * platform decides are in the script; what is answered to each request is of the server that is being tried.
 */
import type { ManualClock } from "@ai-agents/core";
import type { RawRequest, TranscriptTurn } from "@ai-agents/contracts";
import type { FakeRetell } from "./fake-retell.ts";

/** What the server gave back to a request. */
export interface ScriptAnswer {
  /** Read aloud. */
  result: string;
  /** For the model. */
  data?: { status?: string; result?: unknown; reason?: string };
  /** What the model has to do next. */
  then?: string;
}

export type ScriptLine =
  | { caller: string }
  /** Something that the model says by itself: a question, a confirmation of what it heard. */
  | { agent: string }
  /** A request of the model. What comes back is said aloud, unless `isSilent`. */
  | { asks: string; with?: Record<string, unknown> | ((answers: readonly ScriptAnswer[]) => Record<string, unknown>); isSilent?: true };

export interface CallScriptOfRetell {
  callId: string;
  from: string;
  to: string;
  greeting: string;
  lines: readonly ScriptLine[];
  /** What Retell says that it cost. */
  costUsd?: number;
  /** Longer than what was said: they were waiting, or talking to somebody. */
  durationSeconds?: number;
}

export type ScriptMoment = { speaker: "agent" | "caller"; text: string } | { request: string; input: Record<string, unknown>; answer: ScriptAnswer } | { endedBy: "caller" | "agent" | "transfer"; to?: string };

export interface PlayDeps {
  retell: FakeRetell;
  clock: ManualClock;
  /** Delivers to the server, and gives back its answer read as JSON. */
  deliver: (request: RawRequest) => Promise<unknown>;
}

const WORDS_PER_SECOND = 2.6;
const secondsOf = (text: string): number => Math.max(1, Math.round(text.split(/\s+/).length / WORDS_PER_SECOND));

export async function* playCallOfRetell({ retell, clock, deliver }: PlayDeps, { callId, from, to, greeting, lines, costUsd, durationSeconds }: CallScriptOfRetell): AsyncGenerator<ScriptMoment, void, undefined> {
  const startedAt = clock.now().getTime();
  const transcript: TranscriptTurn[] = [];
  const answers: ScriptAnswer[] = [];
  const passed = (): number => Math.round((clock.now().getTime() - startedAt) / 1000);
  const speak = (speaker: "agent" | "caller", text: string): ScriptMoment => {
    transcript.push({ speaker, text, atSeconds: passed() });
    clock.advance(secondsOf(text) * 1000);
    return { speaker, text };
  };
  const end = async (endedBy: "caller" | "agent" | "transfer"): Promise<void> => {
    if (durationSeconds !== undefined && durationSeconds > passed()) clock.advance((durationSeconds - passed()) * 1000);
    await deliver(retell.webhook({ type: "call_ended", callId, at: clock.now().toISOString(), endedBy, transcript: structuredClone(transcript), durationSeconds: passed(), ...(costUsd === undefined ? {} : { costUsd }) }, clock.now()));
  };

  await deliver(retell.webhook({ type: "call_started", callId, from, to, at: clock.now().toISOString() }, clock.now()));
  yield speak("agent", greeting);
  let requests = 0;
  for (const line of lines) {
    if ("caller" in line) yield speak("caller", line.caller);
    else if ("agent" in line) yield speak("agent", line.agent);
    else {
      const input = typeof line.with === "function" ? line.with(answers) : (line.with ?? {});
      const answer = (await deliver(retell.webhook({ type: "tool_requested", callId, toolCallId: `${callId}-${++requests}`, tool: line.asks, input, transcript: structuredClone(transcript) }, clock.now()))) as ScriptAnswer;
      answers.push(answer);
      yield { request: line.asks, input, answer };
      if (line.isSilent !== true && answer.result !== "") yield speak("agent", answer.result);
      const next = /use (\w+)\.$/.exec(answer.then ?? "")?.[1];
      if (next === undefined) continue;
      const endedBy = next === "hang_up" ? "agent" : "transfer";
      yield { endedBy, ...(endedBy === "transfer" ? { to: next } : {}) };
      return end(endedBy);
    }
  }
  yield { endedBy: "caller" };
  await end("caller");
}
