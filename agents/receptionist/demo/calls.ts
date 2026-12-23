/** The calls of the demo. What the caller says is written; everything else happens when it runs. */
import type { CallReport, KnowledgeBase, Language } from "@ai-agents/contracts";
import { addDays, toLocal, type LocalDate, type LocalTime } from "@ai-agents/core";
import type { CallerStep, CallMoment, Fault } from "@ai-agents/voice/testing";
import { BRIGHT_HOME, TIME_ZONE } from "../bright-home/index.ts";
import { blueprint, NOW, openPhone, type Phone } from "./world.ts";

interface DemoCall {
  id: string;
  title: string;
  /** What to look at. */
  what: string;
  language: Language;
  now?: string;
  caller: string;
  from: string;
  steps: readonly CallerStep[];
  faults?: readonly Fault[];
  /** Something that happens outside of the call, when the agent asks for the yes. */
  meanwhile?: { note: string; run: (phone: Phone) => Promise<unknown> };
}

/** 22:10 on that Monday. */
const NIGHT = "2026-07-21T03:10:00.000Z";

export const CALLS: readonly DemoCall[] = [
  {
    id: "books",
    title: "Books, and then changes her mind",
    what: "The line hears “Lora” and “fifty”. She corrects both, interrupts, and later moves the visit. There is only ever one.",
    language: "en",
    caller: "Laura",
    from: "+15125550142",
    steps: [
      { say: "Hi, I need a deep cleaning on Friday at two." },
      { say: "Yes, please." },
      { say: "Laura Gómez.", heardAs: "Lora Gómez." },
      { say: "Five one two, five five five, zero one four two." },
      { say: "Fifteen Elm Street.", heardAs: "Fifty Elm Street." },
      { say: "No, it's Laura: L, A, U, R, A.", interruptsAfterWords: 23 },
      { say: "No, fifteen: one five, Elm Street." },
      { say: "Yes." },
      { say: "Actually, make it Thursday at three." },
      { say: "Yes." },
      { say: "No, that's all." },
    ],
  },
  {
    id: "taken",
    title: "Two people want the last time",
    what: "While she listens to the question, somebody books that time on the website. The agent says so and offers the next ones.",
    language: "en",
    caller: "Alice",
    from: "+15125550119",
    steps: [
      { say: "Can somebody come to repair my door on Friday at two?" },
      { say: "Yes." },
      { say: "Alice Brown." },
      { say: "Five one two, five five five, zero one one nine." },
      { say: "8 Oak Street." },
      { say: "Yes." },
      { say: "The second one." },
      { say: "Yes, that's right." },
      { say: "Goodbye." },
    ],
    meanwhile: {
      note: "On the website, Peter Lang books Friday at 14:00",
      run: ({ calendar }) => calendar.book(BRIGHT_HOME, { service: "Repair visit", customerName: "Peter Lang", customerPhone: "512-555-0163", startsAt: "2026-07-24T19:00:00.000Z", endsAt: "2026-07-24T20:00:00.000Z" }, "website-1"),
    },
  },
  {
    id: "moves",
    title: "Mueve una visita, en español",
    what: "El número que llama no prueba nada: hacen falta dos datos. Antes de hacerlo, dice el cargo por avisar tarde.",
    language: "es",
    caller: "Ramona",
    from: "+15125550177",
    steps: [
      { say: "Hola, quiero cambiar mi visita a mañana a las diez." },
      { say: "Es el número desde el que te llamo." },
      { say: "Cinco uno dos, cinco cinco cinco, cero uno siete siete, y ramona arroba example punto test." },
      { say: "Sí." },
      { say: "Eso es todo, gracias." },
    ],
  },
  {
    id: "message",
    title: "Nobody is in the office",
    what: "It is ten at night. It answers from the documents, does not invent, and takes a message when she asks for a person.",
    language: "en",
    now: NIGHT,
    caller: "Nina",
    from: "+15125550126",
    steps: [
      { say: "Hi, how much is a deep cleaning for three bedrooms?" },
      { say: "And do you clean pools?" },
      { say: "Let me talk to a person." },
      { say: "Okay." },
      { say: "I need the pool cleaned before Saturday." },
      { say: "Nina Park." },
      { say: "Five one two, five five five, zero one two six." },
      { say: "No, thanks." },
    ],
  },
  {
    id: "emergency",
    title: "A smell of gas",
    what: "It does not try to solve it. It says whom to call, and passes the call to the person on duty, at any hour.",
    language: "en",
    now: NIGHT,
    caller: "Tom",
    from: "+15125550134",
    steps: [{ say: "I smell gas in my kitchen, what do I do?" }],
  },
  {
    id: "cut",
    title: "The call is cut while it books",
    what: "The visit is made once, and the team is told that she did not hear it.",
    language: "en",
    caller: "Emma",
    from: "+15125550151",
    steps: [
      { say: "I need a water heater inspection on Friday at nine." },
      { say: "Yes." },
      { say: "Emma Stone." },
      { say: "Five one two, five five five, zero one five one." },
      { say: "22 River Road." },
      { say: "Yes." },
    ],
    faults: [{ request: 3, does: "hang_up_during" }],
  },
];

export interface ShownVisit {
  id: string;
  date: LocalDate;
  from: LocalTime;
  to: LocalTime;
  service: string;
  customer: string;
  isCancelled: boolean;
}
export type ShownMoment = (CallMoment | { type: "meanwhile"; atSeconds: number; note: string }) & { calendar?: ShownVisit[] };

export interface RecordedCall extends Pick<DemoCall, "id" | "title" | "what" | "language" | "caller"> {
  /** In the zone of the business. */
  startedAt: { date: LocalDate; time: LocalTime };
  /** Monday of the week that is shown. */
  week: LocalDate[];
  before: ShownVisit[];
  moments: ShownMoment[];
  report: CallReport;
  lead?: { name: string; phone: string };
}

const visitsOf = ({ calendar }: Phone): ShownVisit[] =>
  calendar.bookings(BRIGHT_HOME).map(({ id, startsAt, endsAt, service, customerName, status }) => {
    const { date, time } = toLocal(startsAt, TIME_ZONE);
    return { id, date, from: time, to: toLocal(endsAt, TIME_ZONE).time, service, customer: customerName, isCancelled: status === "cancelled" };
  });

/** Plays one call for real, and yields each thing when it has happened. */
export async function* playCall(call: DemoCall, knowledge: Pick<KnowledgeBase, "search">): AsyncGenerator<ShownMoment, RecordedCall, undefined> {
  const { id, title, what, language, caller, now = NOW, from, steps, faults, meanwhile } = call;
  const phone = await openPhone({ knowledge, now });
  const before = visitsOf(phone);
  let last = JSON.stringify(before);
  const moments: ShownMoment[] = [];
  const shown = (moment: ShownMoment): ShownMoment => {
    const calendar = visitsOf(phone);
    const isSame = JSON.stringify(calendar) === last;
    last = JSON.stringify(calendar);
    const whole = isSame ? moment : { ...moment, calendar };
    moments.push(whole);
    return whole;
  };

  let isPending = meanwhile !== undefined;
  for await (const moment of phone.play({ callId: id, from, steps, ...(faults === undefined ? {} : { faults }), greeting: blueprint.greeting[language] })) {
    yield shown(moment);
    if (!isPending || moment.type !== "agent" || !moment.text.endsWith("Do you confirm?")) continue;
    isPending = false;
    await meanwhile?.run(phone);
    yield shown({ type: "meanwhile", atSeconds: moment.atSeconds + moment.seconds, note: meanwhile?.note ?? "" });
  }
  await phone.gateway.idle();
  const record = await phone.store.get(BRIGHT_HOME, id);
  if (record?.report === undefined) throw new Error("The call left no record");
  // What was still running when the caller hung up.
  const after = visitsOf(phone);
  const end = moments.at(-1);
  if (end !== undefined && JSON.stringify(after) !== last) end.calendar = after;
  const [lead] = phone.crm.leads;
  const startedAt = toLocal(now, TIME_ZONE);
  return {
    id, title, what, language, caller, startedAt, before, moments,
    week: Array.from({ length: 6 }, (_, index) => addDays("2026-07-20", index)),
    report: record.report,
    ...(lead === undefined ? {} : { lead: { name: [lead.firstName, lead.lastName].filter(Boolean).join(" "), phone: lead.phone ?? "" } }),
  };
}
