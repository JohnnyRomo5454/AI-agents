/** The record of a call: what really happened, from the actions that ran. What the model said only gives warnings. */
import type { AgentBlueprint, CallReport, CallRecord, CallRequest, CallResult, Guards } from "@ai-agents/contracts";
import { cleanText, fold } from "@ai-agents/core";
import { callerWords } from "./heard.ts";
import { forSpeech } from "./speech.ts";

/** What one action means for the team. The agent writes it, because it knows its tools. */
export interface CallNote {
  result?: CallResult;
  /** "Booked a deep cleaning on Tuesday, July 21 at 15:00 for Laura Gómez (code 481927)." */
  done?: string;
  nextStep?: string;
  contact?: { name?: string; phone?: string; email?: string };
  /** When the action already created it in the CRM. */
  leadId?: string;
}

export interface VoiceTool {
  /** What the caller can hear of its result. */
  say(data: unknown, language: CallRecord["language"]): string;
  /** Absent when it leaves nothing to write down, such as looking at free times. */
  note?(input: unknown, data: unknown): CallNote | undefined;
  /** What the result asks of the phone, besides speaking. */
  then?(data: unknown): "hang_up" | "emergency" | undefined;
}

/** The name of the action when code hears an emergency, whatever the model asked for. */
export const EMERGENCY = "emergency";

export interface ReportDeps {
  tools: Readonly<Record<string, VoiceTool>>;
  blueprint: AgentBlueprint;
  guards: Guards;
}

export interface CallFacts {
  report: CallReport;
  contact: NonNullable<CallNote["contact"]>;
  leadId?: string;
}

/** Of these, the last one is how the visit is now. */
const VISIT: readonly CallResult[] = ["booked", "moved", "cancelled"];
const ORDER: readonly CallResult[] = ["message", "handed_off", "wrong_number", "no_answer", "answered"];

const THINKS_IT_IS_BOOKED =
  /(?<!\p{L})(?:(?:you're|you are|it's|it is|that's|that is|visit is|appointment is|booking is) (?:all )?(?:set|booked|confirmed|scheduled|reserved)|i(?:'ve| have)? (?:just )?booked|(?:queda|quedo|esta|he|ha sido|fue) (?:confirmad|reservad|agendad|programad)[oa]|(?:reserve|agende) (?:tu|su|la|el))/u;

const isMoving = (note: CallNote): boolean => note.result !== undefined && VISIT.includes(note.result);

function reasonOf(call: CallRecord): string {
  const turns = (call.ended?.transcript ?? []).filter(({ speaker }) => speaker === "caller").map(({ text }) => cleanText(text));
  // "Hello?" says nothing about what they want.
  return (turns.find((text) => text.split(" ").length >= 4) ?? turns[0] ?? "").slice(0, 200);
}

const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?])\s+/).filter((sentence) => sentence !== "");

/** The words of the agent that nothing supports. They were already heard: somebody has to know it. */
function warningsOf(call: CallRecord, { tools, blueprint, guards }: ReportDeps, notes: readonly CallNote[]): string[] {
  const turns = call.ended?.transcript ?? [];
  const finished = call.requests.flatMap(({ result }) => (result === undefined ? [] : [result.report]));
  const check = guards.openAnswer({
    blueprint,
    system: "",
    results: finished.map((report) => ({ tool: report.tool, ok: report.status === "done" || report.status === "needs_yes", content: JSON.stringify({ data: report.data, input: report.input, asked: report.text }) })),
    sources: [],
    customerMessages: turns.filter(({ speaker }) => speaker === "caller").map(({ text }) => text),
    done: finished.filter(({ status }) => status === "done").map(({ tool, input }) => `${tool} ${JSON.stringify(input)}`),
    tools: blueprint.tools,
    now: new Date(call.startedAt),
  });
  const greeting = new Set(Object.values(blueprint.greeting).map(fold));
  // What the code wrote from a result needs no proof. A model that reads it can add words of its own around it.
  const ours = new Set(finished.flatMap(({ tool, status, data, text }) => [status === "done" ? (tools[tool]?.say(data, call.language) ?? "") : "", forSpeech(text, call.language)]).flatMap(sentencesOf).map(fold));
  const warnings = turns.flatMap(({ speaker, text }) => {
    if (speaker !== "agent" || greeting.has(fold(text))) return [];
    const theirs = sentencesOf(text).filter((sentence) => !ours.has(fold(sentence))).join(" ");
    const problem = theirs === "" ? undefined : check.check(theirs, "");
    return problem === undefined || problem.code === "wrong_citation" || problem.code === "language" ? [] : [`${problem.code}: "${text.slice(0, 200)}"`];
  });
  const saidBooked = turns.some(({ speaker, text }) => speaker === "agent" && THINKS_IT_IS_BOOKED.test(fold(text)));
  return saidBooked && !notes.some(isMoving) ? ["The caller may think that they have a visit, and there is none.", ...warnings] : warnings;
}

/** Whether the agent spoke after having that result: a call can be cut while something is being booked. */
function wasTold(call: CallRecord, { result }: CallRequest): boolean {
  // What took too long was given to a later request.
  const given = call.requests.findLast((request) => request.result?.report.tool === result?.report.tool && JSON.stringify(request.result?.report.data) === JSON.stringify(result?.report.data));
  return given !== undefined && given.isLate !== true && (call.ended?.transcript ?? []).slice(given.turn).some(({ speaker }) => speaker === "agent");
}

export function factsOf(call: CallRecord, deps: ReportDeps): CallFacts {
  const done = call.requests.flatMap((request) => {
    const report = request.result?.report;
    // Without messages it is the same result, told again.
    if (report?.status !== "done" || report.messages.length === 0) return [];
    const note = deps.tools[report.tool]?.note?.(report.input, report.data);
    return note === undefined ? [] : [{ request, note }];
  });
  const notes = done.map(({ note }) => note);
  const finished = call.requests.flatMap(({ result }) => (result === undefined ? [] : [result.report]));
  const isEmergency = finished.some(({ tool }) => tool === EMERGENCY) || notes.some(({ result }) => result === "emergency");
  const handoffs = finished.flatMap(({ handoff }) => (handoff === undefined ? [] : [handoff]));

  const visit = notes.findLast(isMoving)?.result;
  const spoke = callerWords(call.ended?.transcript ?? []) !== "";
  const results = new Set<CallResult | undefined>([...notes.map(({ result }) => result), ...(handoffs.length > 0 || call.ended?.endedBy === "transfer" ? ["handed_off" as const] : [])]);
  const result: CallResult = isEmergency ? "emergency" : (visit ?? ORDER.find((one) => results.has(one)) ?? (spoke ? "nothing" : "no_answer"));

  const nextSteps = notes.flatMap(({ nextStep }) => nextStep ?? []);
  if (isEmergency) nextSteps.unshift("Call them back now: they reported an emergency.");
  const lastMove = done.findLast(({ note }) => isMoving(note));
  if (lastMove !== undefined && call.ended !== undefined && !wasTold(call, lastMove.request)) {
    nextSteps.push(`The call ended before they heard the result. Tell them: ${lastMove.note.done ?? ""}`);
  }
  const waiting = call.requests.findLast(({ result: one }) => one !== undefined && one.report.messages.length > 0)?.result?.report;
  if (waiting?.status === "needs_yes") nextSteps.push(`They never said yes to this, so it was not done: ${waiting.description ?? waiting.tool}.`);
  if (waiting?.status === "needs_staff") nextSteps.push(`Somebody has to approve this: ${waiting.description ?? waiting.tool}.`);
  // A message already says why to call them.
  if (handoffs.length > 0 && call.ended?.endedBy !== "transfer" && result !== "emergency" && result !== "message") nextSteps.push("Call them back: they needed a person, and the call was not passed to anybody.");
  for (const { result: one, tool } of call.requests) if (one === undefined) nextSteps.push(`Check by hand whether "${tool}" was done: nobody knows.`);
  const warnings = warningsOf(call, deps, notes);
  if (warnings.length > 0) nextSteps.push("Read the warnings: the agent said something that nothing supports.");

  const reason = reasonOf(call);
  const things = notes.flatMap((note) => note.done ?? []);
  const outcome = things.length > 0 ? things.join(" ") : result === "emergency" ? "They reported an emergency." : result === "nothing" ? "Nothing was done." : result === "no_answer" ? (spoke ? "There was nobody to talk to." : "Nobody spoke.") : "";
  const summary = [...(reason === "" ? [] : [`They said: "${reason}"${/[.!?]$/.test(reason) ? "" : "."}`]), outcome, ...(nextSteps.length === 0 ? [] : [`Next: ${nextSteps.join(" ")}`])].filter((part) => part !== "").join(" ");
  const leadId = notes.findLast((note) => note.leadId !== undefined)?.leadId;
  return {
    report: { result, reason, summary, done: things, nextSteps: [...new Set(nextSteps)], warnings },
    contact: Object.assign({}, ...notes.map((note) => note.contact ?? {})) as CallFacts["contact"],
    ...(leadId === undefined ? {} : { leadId }),
  };
}

