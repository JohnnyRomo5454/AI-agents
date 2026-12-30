/** The record of a call: what really happened, from the actions that ran. What the model said only gives warnings. */
import type { AgentBlueprint, CallReport, CallRecord, CallRequest, CallResult, Guards, Language, LeadInput } from "@ai-agents/contracts";
import { cleanText, fold, readFigures } from "@ai-agents/core";
import { callerWords } from "./heard.ts";
import { NOTES } from "./notes.ts";
import { forSpeech } from "./speech.ts";

/** What one action means for the team. The agent writes it, because it knows its tools. */
export interface CallNote {
  result?: CallResult;
  /** "Booked a deep cleaning on Tuesday, July 21 at 15:00 for Laura Gómez (code 481927)." */
  done?: string;
  nextStep?: string;
  /** Somebody has to see it before the other ones. */
  isUrgent?: true;
  contact?: { name?: string; phone?: string; email?: string };
  /** When the action already created it in the CRM. */
  leadId?: string;
}

export interface VoiceTool {
  /** What the caller can hear of its result. */
  say(data: unknown, language: CallRecord["language"]): string;
  /** In the language of the team. Absent when it leaves nothing to write down, such as looking at free times. */
  note?(input: unknown, data: unknown, language: Language): CallNote | undefined;
  /** What the result asks of the phone, besides speaking. */
  then?(data: unknown): "hang_up" | "emergency" | undefined;
}

/** The name of the action when code hears an emergency, whatever the model asked for. */
export const EMERGENCY = "emergency";

export interface ReportDeps {
  tools: Readonly<Record<string, VoiceTool>>;
  blueprint: AgentBlueprint;
  guards: Guards;
  /** The one that the team reads. Default: English. */
  teamLanguage?: Language;
}

export interface CallFacts {
  report: CallReport;
  /** An emergency, or something that they said that cannot wait. */
  isUrgent: boolean;
  contact: NonNullable<CallNote["contact"]>;
  /** They wanted something, in these words, and left no message. */
  asked?: string;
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

/** They ask to be called, or say what they came for. Folded, in both languages. */
const ASKS_FOR_A_CALL = /(?<!\p{L})(?:(?:llam|marqu|devuelv|contact|escrib)\p{L}*(?:me|nos)(?!\p{L})|(?:me|nos) (?:pued\p{L}+ |podria\p{L}* )?(?:llam|devuelv|contact)\p{L}*|mi (?:numero|telefono|celular)|call(?:ing)? (?:me|us|back)|(?:me|us) a call|(?:get|be) back to (?:me|us)|(?:my|a) (?:phone )?number (?:is|to)|reach me|text me)/u;
const NEEDS_SOMETHING = /(?<!\p{L})(?:necesit\p{L}+|quier[oae]\p{L}*|quisiera\p{L}*|queria\p{L}*|busc(?:o|amos)|me urge|me interesa|presupuesto|cotiza\p{L}*|(?:una|la|mi) cita|i need|we need|i want(?:ed)?|i'd like|i would like|i'm looking|looking for|interested in|(?:a|an|my) (?:quote|estimate|appointment))(?!\p{L})/u;
const GAVE_UP = /(?<!\p{L})(?:olvid\p{L}*|dejalo|no importa|ya no|me equivoque|equivocad[oa]|forget it|never ?mind|wrong number|no longer)(?!\p{L})/u;

const phonesIn = (text: string): string[] => readFigures(text).figures.flatMap(({ kind, values }) => (kind === "phone" ? values.slice(0, 1) : []));

/** What somebody who left no message still waits for, in their own words. A call can be cut before the agent writes it down. */
function pendingOf(call: CallRecord, isAnswered: boolean): { said: string; phone?: string } | undefined {
  const turns = (call.ended?.transcript ?? []).filter(({ speaker }) => speaker === "caller").map(({ text }) => cleanText(text));
  if (GAVE_UP.test(fold(turns.at(-1) ?? ""))) return undefined;
  const phone = turns.flatMap(phonesIn).at(-1);
  const asks = turns.findLast((text) => ASKS_FOR_A_CALL.test(fold(text)) || phonesIn(text).length > 0) ?? (isAnswered ? undefined : turns.find((text) => NEEDS_SOMETHING.test(fold(text))));
  return asks === undefined ? undefined : { said: asks.slice(0, 300), ...(phone === undefined ? {} : { phone }) };
}

const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?])\s+/).filter((sentence) => sentence !== "");

/** The words of the agent that nothing supports. They were already heard: somebody has to know it. */
function warningsOf(call: CallRecord, { tools, blueprint, guards, teamLanguage = "en" }: ReportDeps, notes: readonly CallNote[]): string[] {
  const turns = call.ended?.transcript ?? [];
  const finished = call.requests.flatMap(({ result }) => (result === undefined ? [] : [result.report]));
  const check = guards.openAnswer({
    blueprint,
    system: "",
    results: [
      // What the owner wrote for it to know: it says it without asking anything.
      { tool: "instructions", ok: true, content: blueprint.instructions },
      ...finished.map((report) => ({ tool: report.tool, ok: report.status === "done" || report.status === "needs_yes", content: JSON.stringify({ data: report.data, input: report.input, asked: report.text }) })),
    ],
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
    return problem === undefined || problem.code === "wrong_citation" || problem.code === "language" ? [] : [`${NOTES[teamLanguage].problems[problem.code]}: "${text.slice(0, 200)}"`];
  });
  const saidBooked = turns.some(({ speaker, text }) => speaker === "agent" && THINKS_IT_IS_BOOKED.test(fold(text)));
  return saidBooked && !notes.some(isMoving) ? [NOTES[teamLanguage].thinksBooked, ...warnings] : warnings;
}

/** Whether the agent spoke after having that result: a call can be cut while something is being booked. */
function wasTold(call: CallRecord, { result }: CallRequest): boolean {
  // What took too long was given to a later request.
  const given = call.requests.findLast((request) => request.result?.report.tool === result?.report.tool && JSON.stringify(request.result?.report.data) === JSON.stringify(result?.report.data));
  return given !== undefined && given.isLate !== true && (call.ended?.transcript ?? []).slice(given.turn).some(({ speaker }) => speaker === "agent");
}

export function factsOf(call: CallRecord, deps: ReportDeps): CallFacts {
  const { teamLanguage = "en" } = deps;
  const words = NOTES[teamLanguage];
  const done = call.requests.flatMap((request) => {
    const report = request.result?.report;
    // Without messages it is the same result, told again.
    if (report?.status !== "done" || report.messages.length === 0) return [];
    const note = deps.tools[report.tool]?.note?.(report.input, report.data, teamLanguage);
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
  if (isEmergency) nextSteps.unshift(words.callNow);
  const lastMove = done.findLast(({ note }) => isMoving(note));
  if (lastMove !== undefined && call.ended !== undefined && !wasTold(call, lastMove.request)) {
    nextSteps.push(words.tellThem(lastMove.note.done ?? ""));
  }
  const waiting = call.requests.findLast(({ result: one }) => one !== undefined && one.report.messages.length > 0)?.result?.report;
  if (waiting?.status === "needs_yes") nextSteps.push(words.noYes(waiting.description ?? waiting.tool));
  if (waiting?.status === "needs_staff") nextSteps.push(words.approve(waiting.description ?? waiting.tool));
  // A message already says why to call them.
  if (handoffs.length > 0 && call.ended?.endedBy !== "transfer" && result !== "emergency" && result !== "message") nextSteps.push(words.neededPerson);
  for (const { result: one, tool } of call.requests) if (one === undefined) nextSteps.push(words.checkByHand(tool));
  const pending = nextSteps.length === 0 && (result === "nothing" || result === "answered") ? pendingOf(call, result === "answered") : undefined;
  if (pending !== undefined) nextSteps.push(words.wantsAnswer(pending.said));
  const warnings = warningsOf(call, deps, notes);
  if (warnings.length > 0) nextSteps.push(words.readWarnings);

  const reason = reasonOf(call);
  const things = notes.flatMap((note) => note.done ?? []);
  const outcome = things.length > 0 ? things.join(" ") : result === "emergency" ? words.emergency : result === "nothing" ? (pending === undefined ? words.nothingDone : "") : result === "no_answer" ? (spoke ? words.nobodyThere : words.nobodySpoke) : "";
  const summary = [...(reason === "" ? [] : [`${words.theySaid}: "${reason}"${/[.!?]$/.test(reason) ? "" : "."}`]), outcome, ...(nextSteps.length === 0 ? [] : [`${words.next}: ${nextSteps.join(" ")}`])].filter((part) => part !== "").join(" ");
  const leadId = notes.findLast((note) => note.leadId !== undefined)?.leadId;
  return {
    report: { result, reason, summary, done: things, nextSteps: [...new Set(nextSteps)], warnings },
    isUrgent: isEmergency || notes.some((note) => note.isUrgent === true),
    contact: Object.assign({}, pending?.phone === undefined ? {} : { phone: pending.phone }, ...notes.map((note) => note.contact ?? {})) as CallFacts["contact"],
    ...(pending === undefined ? {} : { asked: pending.said }),
    ...(leadId === undefined ? {} : { leadId }),
  };
}

/** The person of a call, as a CRM takes them. Undefined when there is nobody to call back. */
export function leadOf(call: CallRecord, { report, contact }: CallFacts, source: string): LeadInput | undefined {
  const phone = contact.phone ?? (call.from === "" ? undefined : call.from);
  const isNobody = report.result === "no_answer" || report.result === "wrong_number";
  if (isNobody || (phone === undefined && contact.email === undefined)) return undefined;
  const [firstName, ...rest] = contact.name?.split(" ") ?? [];
  const lastName = rest.join(" ");
  return {
    ...(firstName === undefined ? {} : { firstName }),
    ...(lastName === "" ? {} : { lastName }),
    ...(phone === undefined ? {} : { phone }),
    ...(contact.email === undefined ? {} : { email: contact.email }),
    message: report.reason === "" ? report.summary : report.reason,
    source,
    conversationId: call.conversationId,
  };
}
