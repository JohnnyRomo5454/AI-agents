import type { KnowledgeBase } from "@ai-agents/contracts";
import { CALLS, playCall, type RecordedCall } from "./calls.ts";
import { lineOf, recordOf } from "./terminal.ts";

/** Plays every call, telling each line when it happens. */
export async function recordCalls(knowledge: Pick<KnowledgeBase, "search">, print: (line: string) => void): Promise<RecordedCall[]> {
  print("Bright Home is an invented company, the calls are scripts, and the model is a mock: rules, not intelligence.");
  print("What you see working is what is around it: its tools, its calendar, its limits and its records.");
  const recorded: RecordedCall[] = [];
  for (const call of CALLS) {
    print(`\n--- ${call.title}\n`);
    const moments = playCall(call, knowledge);
    let next = await moments.next();
    for (; next.done !== true; next = await moments.next()) print(lineOf(next.value));
    recorded.push(next.value);
    print("");
    for (const line of recordOf(next.value)) print(line);
  }
  return recorded;
}
