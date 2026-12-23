import type { Booking } from "@ai-agents/contracts";
import type { CallMoment, CallScript } from "@ai-agents/voice/testing";
import { BRIGHT_HOME } from "../bright-home/index.ts";
import { MARCUS, NORA, RAMONA, type Phone } from "../demo/world.ts";

/** What a call was, once it ended. */
export async function finish(phone: Phone, moments: AsyncIterable<CallMoment>, callId: string) {
  const all: CallMoment[] = [];
  for await (const moment of moments) all.push(moment);
  await phone.gateway.idle();
  const said = all.flatMap((moment) => (moment.type === "agent" ? [moment.text] : []));
  const record = await phone.store.get(BRIGHT_HOME, callId);
  return { all, said, last: said.at(-1) ?? "", end: all.find((moment) => moment.type === "ended"), record, report: record?.report };
}
export const call = (phone: Phone, script: Omit<CallScript, "to" | "greeting" | "callId" | "from"> & { callId?: string; from?: string }) => {
  const { callId = "call-1", from = "+15125550142" } = script;
  return finish(phone, phone.play({ ...script, callId, from }), callId);
};

const SEEDED = [MARCUS, RAMONA, NORA].map(({ customerPhone }) => customerPhone);
/** The visits that were not there before the calls. */
export const newVisits = (phone: Phone): Booking[] => phone.calendar.bookings(BRIGHT_HOME).filter(({ customerPhone }) => customerPhone === undefined || !SEEDED.includes(customerPhone));

export const say = (...lines: string[]): { say: string }[] => lines.map((line) => ({ say: line }));
/** Everything until the question: "Friday at two, for Laura Gómez". */
export const UNTIL_THE_QUESTION = say("Hi, I need a repair on Friday at two", "yes please", "Laura Gómez", "five one two, five five five, zero one four two", "12 Elm Street");
/** 14:00 in Riverton. */
export const FRIDAY_AT_TWO = "2026-07-24T19:00:00.000Z";
