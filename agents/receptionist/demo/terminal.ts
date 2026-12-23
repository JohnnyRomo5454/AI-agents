/** A call, line by line, as it happens. */
import type { RecordedCall, ShownMoment } from "./calls.ts";
import { explain } from "./explain.ts";

const clock = (seconds: number): string => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const short = (value: unknown): string => {
  const text = JSON.stringify(value);
  return text.length > 150 ? `${text.slice(0, 149)}…` : text;
};

export function lineOf(moment: ShownMoment): string {
  const at = clock(moment.atSeconds);
  switch (moment.type) {
    case "started":
      return `${at}  · the phone rings`;
    case "agent":
      return `${at}  Agent   ${moment.text}${moment.wasCut ? " —" : ""}`;
    case "caller":
      return `${at}  Caller  ${moment.text}${moment.heardAs === undefined ? "" : `   [heard: ${moment.heardAs}]`}`;
    case "silence":
      return `${at}  · silence, ${moment.seconds} s`;
    case "tool":
      return `${at}    > ${moment.call.name} ${short(moment.call.input)}`;
    case "reply":
      return `${at}    < ${explain(moment).text}`;
    case "meanwhile":
      return `${at}  · ${moment.note}`;
    case "ended":
      return `${at}  · ${moment.endedBy === "transfer" ? `passed to ${moment.transferTo ?? "a person"}` : moment.endedBy === "agent" ? "the agent hangs up" : "the caller hangs up"}`;
  }
}

/** What stays written down. */
export const recordOf = ({ report, lead }: RecordedCall): string[] => [
  `Result    ${report.result.replace("_", " ")}`,
  `Summary   ${report.summary}`,
  ...(lead === undefined ? [] : [`CRM       ${lead.name === "" ? "Unknown" : lead.name}, ${lead.phone}`]),
];
