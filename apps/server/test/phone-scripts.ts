/** Calls that several tests make. */
import type { VisitResult } from "@ai-agents/receptionist";
import type { ScriptAnswer, ScriptLine, ScriptMoment } from "@ai-agents/voice/testing";

export const GOODBYE: ScriptLine[] = [{ caller: "No, gracias. Adiós." }, { asks: "end_call", with: { reason: "finished" } }];

export const messageOf = (about: string, more: Record<string, unknown> = {}): ScriptLine[] => [
  { caller: `Hola, ${about}.` },
  { agent: "Claro. ¿Cómo te llamas?" },
  { caller: "Laura Gómez." },
  { agent: "¿Y a qué teléfono te llamamos?" },
  { caller: "Seis cero cuatro, cinco cinco cinco, cero uno cuatro dos." },
  { asks: "take_message", with: { about, name: "Laura Gómez", phone: "604 555 0142", ...more } },
  ...GOODBYE,
];

const firstTime = (answers: readonly ScriptAnswer[]): string => {
  const { options } = answers.findLast(({ data }) => data?.result !== undefined && "options" in (data.result as object))?.data?.result as { options: { startsAt: string }[] };
  return options[0]?.startsAt ?? "";
};
export interface BookingOptions {
  when?: string;
  service?: string;
  mayText?: boolean;
  name?: string;
  phone?: string;
}

/** Until the yes: what comes after is of each test. */
export const askToBook = ({ when = "el viernes a las dos de la tarde", service = "Limpieza profunda", mayText = true, name = "Laura Gómez", phone = "604 555 0142" }: BookingOptions = {}): ScriptLine[] => [
  { caller: `Hola, necesito una limpieza profunda ${when}.` },
  { asks: "find_times", with: { service, when } },
  { caller: "Sí, por favor." },
  { agent: "¿A nombre de quién?" },
  { caller: `${name}.` },
  { agent: "¿Un teléfono y la dirección? ¿Y quieres que te recordemos la visita por mensaje de texto?" },
  { caller: "Seis cero cuatro, cinco cinco cinco, cero uno cuatro dos. Calle Alder quince. Sí, un mensaje está bien." },
  { asks: "book_visit", with: (answers) => ({ service, startsAt: firstTime(answers), name, phone, address: "15 Alder Street", mayText }) },
  { caller: "Sí." },
  { asks: "confirm_action" },
];
export const book = (options: BookingOptions = {}): ScriptLine[] => [...askToBook(options), ...GOODBYE];

/** What the last request of that tool, or its yes, gave back. */
export function visitIn(moments: readonly ScriptMoment[]): VisitResult {
  for (const moment of [...moments].reverse()) {
    if (!("request" in moment)) continue;
    const result = moment.answer.data?.result as VisitResult | undefined;
    if (result?.done === true && result.code !== undefined) return result;
  }
  throw new Error("No visit was booked");
}
export const saidIn = (moments: readonly ScriptMoment[]): string[] => moments.flatMap((moment) => ("speaker" in moment && moment.speaker === "agent" ? [moment.text] : []));
