import type { ModelEvent, ModelProvider, ModelRequest } from "@ai-agents/contracts";
import { contractRequests } from "../../src/testing/index.ts";

/** Reads a whole answer, or what came before the error. */
export async function play(model: ModelProvider, request: ModelRequest = contractRequests.text) {
  const events: ModelEvent[] = [];
  let error: unknown;
  try {
    for await (const event of model.stream(request, new AbortController().signal)) events.push(event);
  } catch (caught) {
    error = caught;
  }
  const text = events.map((event) => (event.type === "text" ? event.delta : "")).join("");
  const calls = events.flatMap((event) => (event.type === "tool_call" ? [event.call] : []));
  const done = events.find((event) => event.type === "done");
  return { events, text, calls, done, error };
}
