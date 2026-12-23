/** What the code did with each request, for somebody who has never seen the code. */
import type { CallMoment } from "@ai-agents/voice/testing";
import type { FoundTimes } from "../agenda.ts";
import type { VisitResult, VisitsFound } from "../tools.ts";

type Reply = Extract<CallMoment, { type: "reply" }>;

export interface Explained {
  text: string;
  /** `held`: the code stopped something. `changed`: the calendar or the CRM is not the same. */
  kind: "looked" | "held" | "changed";
}

const DAY = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const when = ({ date, time }: { date?: string; time?: string }): string => (date === undefined ? "" : `${DAY.format(new Date(`${date}T12:00:00Z`))} at ${time ?? "?"}`);

const PROBLEMS: Record<NonNullable<VisitResult["problem"]>, string> = {
  taken: "Somebody took that time first. Nothing changed, and the next free ones are offered",
  already_booked: "They already have that visit. A second one was not booked",
  not_found: "Those details match no visit. The caller is not told which one is wrong",
  too_many: "Too many tries. Nothing was checked",
  already_cancelled: "It was already cancelled",
  passed: "That visit has started. Nothing changed",
};

function ofVisit({ done, problem, code, ...moment }: VisitResult): Explained {
  if (!done) return { kind: "held", text: PROBLEMS[problem ?? "not_found"] };
  return { kind: "changed", text: `The calendar changed once: ${when(moment)}, code ${code ?? "?"}` };
}

export function explain({ tool, reply }: Reply): Explained {
  const { status = "done", result, reason } = (reply.data ?? {}) as { status?: string; result?: unknown; reason?: string };
  if (status === "waiting_for_their_yes") {
    return { kind: "held", text: reason === undefined ? "Nothing is done yet. It waits for a yes to the whole question" : "They had not heard the whole question. It is read again" };
  }
  if (status === "emergency") return { kind: "held", text: "An emergency. The words come from the code, and the call goes to the person on duty" };
  if (status === "passing_to_a_person") return { kind: "changed", text: "The call goes to a person" };
  if (status === "nobody_is_there") return { kind: "held", text: "The office is closed. It offers to take a message" };
  if (status !== "done") return { kind: "held", text: `Nothing was done. ${reason ?? ""}`.trim() };
  if (tool === "find_times") {
    const { match, options, problem } = result as FoundTimes;
    if (problem !== undefined) return { kind: "held", text: "That day is not clear, so it asks again" };
    return { kind: "looked", text: match === "none" ? "Nothing is free" : `${match === "other_time" ? "Not free. The nearest: " : "Free: "}${options.map(when).join("; ")}` };
  }
  if (tool === "check_visit") {
    const { found, visits, problem } = result as VisitsFound;
    return found ? { kind: "looked", text: `Two details match. The visit is on ${visits.map(when).join(", ")}` } : { kind: "held", text: PROBLEMS[problem ?? "not_found"] };
  }
  if (tool === "search_knowledge") return (result as { answerable: boolean }).answerable ? { kind: "looked", text: "Found in the documents of the business" } : { kind: "held", text: "The documents do not say it" };
  if (tool === "take_message") return { kind: "changed", text: "The message is in the CRM" };
  if (tool === "end_call") return { kind: "looked", text: "Hangs up" };
  return ofVisit(result as VisitResult);
}
