/** What the phone of a business writes: to its team, and to the customers who may be written to. In English and in Spanish. */
import type { CallRecord, CallReport, CallResult, Language, TextMessage } from "@ai-agents/contracts";
import { addDays, cleanText, readFigures, sameFigure, toLocal, writtenDate, writtenMoment, writtenPhone, type LocalDate } from "@ai-agents/core";
import type { CallFacts } from "@ai-agents/voice";

/** One thing that the team should know. The title, who and when, what, and what is next are also the four values of the template of WhatsApp. */
export interface Notice {
  title: string;
  who: string;
  when?: string;
  what: string;
  /** What somebody has to do. */
  next: string;
  /** The same as `what`, in several lines, for the messengers that take any text. A value of a template has only one. */
  long?: string;
  /** What does not fit in a template. */
  more?: string;
}

const TITLES: Record<CallResult, Record<Language, string>> = {
  emergency: { en: "EMERGENCY", es: "EMERGENCIA" },
  booked: { en: "New visit", es: "Nueva visita" },
  moved: { en: "Visit moved", es: "Visita movida" },
  cancelled: { en: "Visit cancelled", es: "Visita cancelada" },
  message: { en: "New message", es: "Nuevo recado" },
  handed_off: { en: "They asked for a person", es: "Pidió hablar con una persona" },
  answered: { en: "Call answered", es: "Llamada atendida" },
  wrong_number: { en: "Wrong number or sales", es: "Número equivocado o ventas" },
  no_answer: { en: "They called and did not speak", es: "Llamó y no habló" },
  nothing: { en: "They called and left nothing", es: "Llamó y no dejó nada" },
};

const WORDS = {
  en: {
    hidden: "Hidden number",
    calledFrom: "called from",
    aHiddenOne: "a hidden number",
    minutes: (count: number) => (count === 1 ? "1 minute" : `${count} minutes`),
    lessThanOne: "less than a minute",
    nothingToDo: "Nothing.",
    asked: "They asked for something and left no message",
    askedFor: "They asked for this",
    callBack: "Call them back.",
    nothingDone: "Nothing was done.",
    next: "To do",
    said: "They said",
    corrected: (phone: string) => `(Later they corrected it: ${phone})`,
    careful: "Careful",
    correction: "Correction",
    urgent: "Urgent",
    assistant: "Your phone assistant",
  },
  es: {
    hidden: "Número oculto",
    calledFrom: "llamó desde",
    aHiddenOne: "un número oculto",
    minutes: (count: number) => (count === 1 ? "1 minuto" : `${count} minutos`),
    lessThanOne: "menos de un minuto",
    nothingToDo: "Nada.",
    asked: "Pidió algo y no dejó recado",
    askedFor: "Pidió esto",
    callBack: "Llámale.",
    nothingDone: "No se hizo nada.",
    next: "Qué falta",
    said: "Dijo",
    corrected: (phone: string) => `(Después lo corrigió: ${phone})`,
    careful: "Ojo",
    correction: "Corrección",
    urgent: "Urgente",
    assistant: "Tu asistente telefónico",
  },
} as const;

const DOMAIN = /(?:https?:\/\/)?(?<![\p{L}\p{N}@._-])((?:[\p{L}\p{N}-]{1,63}\.)+)(\p{L}{2,24})(?=$|[^\p{L}\p{N}@_-])/giu;

/**
 * An address of the web that a stranger said or wrote, so that it can be read and not opened: "bank.example" becomes
 * "bank(dot)example". Telegram and the programs of email turn every address into a link by themselves.
 */
export const withoutLinks = (text: string, language: Language): string =>
  text.replace(DOMAIN, (whole: string, labels: string, last: string) => (/^\d+\.$/.test(labels) ? whole : `${labels}${last}`.replaceAll(".", language === "es" ? "(punto)" : "(dot)")));

const minutesOf = (seconds: number, language: Language): string => (seconds < 60 ? WORDS[language].lessThanOne : WORDS[language].minutes(Math.round(seconds / 60)));

/** For the ones who only want to be told of what matters. */
export const isImportant = ({ result, nextSteps, warnings }: CallReport): boolean =>
  nextSteps.length > 0 || warnings.length > 0 || !(["answered", "wrong_number", "no_answer", "nothing"] satisfies CallResult[] as readonly CallResult[]).includes(result);

const sentence = (text: string): string => (/[.!?…"]$/.test(text) ? text : `${text}.`);
const capital = (text: string): string => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;

export interface CallNoticeOptions {
  language: Language;
  timeZone: string;
  /** They were told something else about this call before. */
  isCorrection?: boolean;
}

/** Whether those words have a phone that is not the one of the contact. */
const isOtherIn = (said: string, phone: string | undefined): boolean =>
  phone !== undefined && readFigures(said).figures.some((figure) => figure.kind === "phone" && !sameFigure(figure, { kind: "phone", values: [phone.replace(/\D/g, "")], text: "", at: 0 }));

/** The contact is what they said in the call; the number that they called from proves nothing. */
export function callNotice(call: CallRecord, { report, contact, isUrgent, asked }: Pick<CallFacts, "report" | "contact" | "isUrgent" | "asked">, { language, timeZone, isCorrection = false }: CallNoticeOptions): Notice {
  const words = WORDS[language];
  const clean = (text: string): string => withoutLinks(cleanText(text), language);
  const from = call.from === "" ? words.hidden : writtenPhone(call.from);
  const phone = contact.phone === undefined ? undefined : writtenPhone(contact.phone);
  const phones = phone === undefined || phone === from ? from : `${phone} (${words.calledFrom} ${call.from === "" ? words.aHiddenOne : from})`;
  const email = contact.email;
  const moment = writtenMoment(toLocal(call.startedAt, timeZone), language);
  const who = [...(contact.name === undefined ? [] : [clean(contact.name)]), phones, ...(email === undefined ? [] : [email])].join(", ");
  const title = [...(isCorrection ? [words.correction] : []), ...(isUrgent && report.result !== "emergency" ? [words.urgent] : []), asked === undefined ? TITLES[report.result][language] : words.asked].join(". ");
  // The first thing that they said can have the phone that they corrected after.
  const isOther = isOtherIn(report.reason, contact.phone);
  const more = [
    // Once is enough.
    ...(report.reason === "" || (asked !== undefined && asked.startsWith(report.reason)) ? [] : [`${words.said}: "${clean(report.reason)}"${isOther ? ` ${words.corrected(phone ?? "")}` : ""}`]),
    ...(report.warnings.length === 0 ? [] : [`${words.careful}: ${report.warnings.map(clean).join(" ")}`]),
  ].join("\n\n");
  const steps = asked === undefined ? report.nextSteps : [words.callBack, ...report.nextSteps.slice(1)];
  const done = [...report.done.map((one) => sentence(clean(one))), ...(asked === undefined ? [] : [`${words.askedFor}: "${clean(asked)}"${isOtherIn(asked, contact.phone) ? ` ${words.corrected(phone ?? "")}` : ""}`])];
  return {
    title,
    who,
    when: capital(`${moment}, ${minutesOf(call.ended?.durationSeconds ?? 0, language)}`),
    what: done.length === 0 ? words.nothingDone : done.join(" "),
    next: steps.length === 0 ? words.nothingToDo : steps.map((one) => sentence(clean(one))).join(" "),
    ...(more === "" ? {} : { more }),
  };
}

/** As each messenger takes it. */
export function toMessage({ title, who, when, what, long = what, next, more }: Notice, language: Language, business: string): Omit<TextMessage, "to" | "idempotencyKey"> {
  const words = WORDS[language];
  const text = [title, when === undefined ? who : `${who}\n${when}`, long, ...(next === words.nothingToDo ? [] : [`${words.next}: ${next}`]), ...(more === undefined ? [] : [more])].join("\n\n");
  return { subject: `${title} - ${business}`, text, values: [title, when === undefined ? who : `${sentence(who)} ${when}`, what, next] };
}

/** Nobody knows whether the first try arrived: with this, whoever gets two does not call the customer twice. */
export function maybeRepeated<T extends { text: string; values?: string[] | undefined }>(message: T, language: Language): T {
  const mark = language === "es" ? "Posible repetido" : "Maybe repeated";
  const [title, ...rest] = message.values ?? [];
  return { ...message, text: `${mark}. ${message.text}`, ...(title === undefined ? {} : { values: [`${mark}. ${title}`, ...rest] }) };
}

/** For the other places of the team, when one of them stopped getting the notices. */
export function undeliveredNotice(place: string, language: Language): Notice {
  return language === "es"
    ? { title: "Un aviso no llegó", who: WORDS.es.assistant, what: `No se pudo entregar un aviso por ${place}. El mismo aviso se mandó también aquí.`, next: "Revisa ese destino: hasta que funcione, los avisos solo llegan aquí." }
    : { title: "A notice did not arrive", who: WORDS.en.assistant, what: `A notice could not be delivered by ${place}. The same notice was also sent here.`, next: "Look at that place: until it works, the notices only arrive here." };
}

// ---------------------------------------------------------------- how much it was used

export interface MonthUse {
  /** Used in the month until now. */
  minutes: number;
  limit: number;
  usd: number;
  /** Where the calls go when it is reached. Undefined: the assistant goes on answering. */
  goesTo?: string;
  /** The first day of the next month. */
  until: LocalDate;
}

const money = (usd: number): string => `US$${usd.toFixed(usd < 10 ? 2 : 0)}`;

export function limitNotice(kind: "near" | "reached" | "back", use: MonthUse, language: Language): Notice {
  const { minutes, limit, usd, goesTo, until } = use;
  const used = Math.round(minutes);
  const phone = goesTo === undefined ? "" : writtenPhone(goesTo);
  const day = writtenDate(until, language);
  const isSpanish = language === "es";
  const who = WORDS[language].assistant;
  const spent = isSpanish ? `Este mes van ${used} de ${limit} minutos, unos ${money(usd)}.` : `${used} of ${limit} minutes this month, about ${money(usd)}.`;
  if (kind === "back") {
    return isSpanish
      ? { title: "El asistente vuelve a contestar", who, what: "Las llamadas ya no van directo a tu teléfono.", next: WORDS.es.nothingToDo }
      : { title: "The assistant answers again", who, what: "The calls no longer go straight to your phone.", next: WORDS.en.nothingToDo };
  }
  if (kind === "near") {
    return isSpanish
      ? { title: "El límite del mes está cerca", who, what: spent, next: goesTo === undefined ? "Si se llega al límite, el asistente sigue contestando." : `Si se llega al límite, las llamadas irán directo al ${phone} hasta el ${day}. Para evitarlo, sube el límite.` }
      : { title: "The limit of the month is near", who, what: spent, next: goesTo === undefined ? "If it is reached, the assistant goes on answering." : `If it is reached, the calls will go straight to ${phone} until ${day}. To avoid it, raise the limit.` };
  }
  return isSpanish
    ? { title: "Se llegó al límite del mes", who, what: spent, next: goesTo === undefined ? "El asistente sigue contestando, y el consumo sigue subiendo." : `Desde ahora las llamadas van directo al ${phone}, hasta el ${day}. Para que el asistente vuelva antes, sube el límite.` }
    : { title: "The limit of the month was reached", who, what: spent, next: goesTo === undefined ? "The assistant goes on answering, and the use goes on growing." : `From now on the calls go straight to ${phone}, until ${day}. For the assistant to come back before, raise the limit.` };
}

// ---------------------------------------------------------------- the week

export interface Week {
  /** The first day, and the last one, which is inside. */
  from: LocalDate;
  to: LocalDate;
  calls: number;
  minutes: number;
  /** Outside of the hours of the team. */
  closed: number;
  results: Readonly<Partial<Record<CallResult, number>>>;
  before: number;
  month?: { minutes: number; limit: number };
}

type Counted = { one: string; many: string };
const COUNTED: Record<Language, readonly (readonly [results: readonly CallResult[], words: Counted])[]> = {
  en: [
    [["booked"], { one: "visit booked", many: "visits booked" }],
    [["moved"], { one: "visit moved", many: "visits moved" }],
    [["cancelled"], { one: "visit cancelled", many: "visits cancelled" }],
    [["message"], { one: "message taken", many: "messages taken" }],
    [["handed_off"], { one: "asked for a person", many: "asked for a person" }],
    [["emergency"], { one: "emergency", many: "emergencies" }],
    [["answered"], { one: "only had a question", many: "only had a question" }],
    [["nothing", "no_answer"], { one: "hung up without saying what they needed", many: "hung up without saying what they needed" }],
    [["wrong_number"], { one: "wrong number or sales call", many: "wrong numbers or sales calls" }],
  ],
  es: [
    [["booked"], { one: "visita reservada", many: "visitas reservadas" }],
    [["moved"], { one: "visita movida", many: "visitas movidas" }],
    [["cancelled"], { one: "visita cancelada", many: "visitas canceladas" }],
    [["message"], { one: "recado", many: "recados" }],
    [["handed_off"], { one: "pidió hablar con una persona", many: "pidieron hablar con una persona" }],
    [["emergency"], { one: "emergencia", many: "emergencias" }],
    [["answered"], { one: "solo tenía una pregunta", many: "solo tenían una pregunta" }],
    [["nothing", "no_answer"], { one: "colgó sin decir qué necesitaba", many: "colgaron sin decir qué necesitaban" }],
    [["wrong_number"], { one: "número equivocado o venta", many: "números equivocados o ventas" }],
  ],
};

export function weekNotice({ from, to, calls, minutes, closed, results, before, month }: Week, language: Language): Notice {
  const isSpanish = language === "es";
  const who = isSpanish ? `Del ${writtenDate(from, "es")} al ${writtenDate(to, "es")}.` : `From ${writtenDate(from, "en")} to ${writtenDate(to, "en")}.`;
  const title = isSpanish ? "Resumen de la semana" : "The week in calls";
  const used = Math.round(minutes);
  const counts = COUNTED[language].flatMap(([names, words]) => {
    const count = names.reduce((sum, name) => sum + (results[name] ?? 0), 0);
    return count === 0 ? [] : [`${count} ${count === 1 ? words.one : words.many}`];
  });
  const what = isSpanish
    ? calls === 0
      ? `No llamó nadie. La semana anterior: ${before}.`
      : `${calls} ${calls === 1 ? "llamada" : "llamadas"}, ${WORDS.es.minutes(used)}. ${closed === 0 ? "Todas dentro de tu horario" : `${closed} fuera de tu horario`}. La semana anterior: ${before}.`
    : calls === 0
      ? `Nobody called. The week before: ${before}.`
      : `${calls} ${calls === 1 ? "call" : "calls"}, ${WORDS.en.minutes(used)}. ${closed === 0 ? "All of them in your hours" : `${closed} outside of your hours`}. The week before: ${before}.`;
  const ofMonth = month === undefined ? [] : [isSpanish ? `Este mes van ${Math.round(month.minutes)} de ${month.limit} minutos.` : `${Math.round(month.minutes)} of ${month.limit} minutes this month.`];
  return {
    title,
    who,
    what: [what, ...(counts.length === 0 ? [] : [`${counts.join(", ")}.`]), ...ofMonth].join(" "),
    long: [what, ...(counts.length === 0 ? [] : [counts.join("\n")]), ...ofMonth].join("\n\n"),
    next: WORDS[language].nothingToDo,
  };
}

// ---------------------------------------------------------------- to a customer

/**
 * The first name, and only when it is one. A name is said by whoever calls, and the text goes to the phone that they
 * said: with anything else in it, a stranger could write to anybody through us.
 */
export function firstNameOf(name: string | undefined): string {
  const [first = ""] = cleanText(name ?? "").split(" ");
  return /^\p{Lu}(?=.*\p{Ll})[\p{L}'’-]{1,19}$/u.test(first) ? first : "";
}

export type CustomerWords =
  | { kind: "missed_call"; business: string }
  | { kind: "reminder"; business: string; name: string; startsAt: string; timeZone: string }
  | { kind: "review"; business: string; name: string; link: string };

export function customerText(about: CustomerWords, language: Language): Omit<TextMessage, "to" | "idempotencyKey"> {
  const isSpanish = language === "es";
  const stop = isSpanish ? "Para no recibir más mensajes, responde ALTO." : "Reply STOP to get no more messages.";
  const { business } = about;
  const hello = "name" in about && about.name !== "" ? (isSpanish ? `Hola, ${about.name}.` : `Hi ${about.name}.`) : isSpanish ? "Hola." : "Hi.";
  // A template cannot leave a value empty.
  const name = "name" in about && about.name !== "" ? about.name : isSpanish ? "qué tal" : "there";
  switch (about.kind) {
    case "missed_call":
      return {
        text: isSpanish ? `Hola, somos ${business}. Vimos tu llamada y no alcanzamos a ayudarte. ¿Qué necesitas? Puedes responder aquí. ${stop}` : `Hi, this is ${business}. We saw your call and we could not help you. What do you need? You can reply here. ${stop}`,
        values: [business],
      };
    case "reminder": {
      const when = writtenMoment(toLocal(about.startsAt, about.timeZone), language);
      return {
        text: isSpanish ? `${hello} Te recordamos tu visita con ${business}: ${sentence(when)} Si necesitas cambiarla, responde a este mensaje. ${stop}` : `${hello} A reminder of your visit with ${business}: ${sentence(when)} If you need to change it, reply to this message. ${stop}`,
        values: [name, business, when],
      };
    }
    case "review":
      return {
        text: isSpanish ? `${hello} Gracias por elegir a ${business}. Si tienes un minuto, cuéntanos cómo te fue: ${about.link} ${stop}` : `${hello} Thank you for choosing ${business}. If you have a minute, tell us how it went: ${about.link} ${stop}`,
        values: [name, business, about.link],
      };
  }
}

/** Their answer to a text, for the team. */
export function replyNotice({ from, text }: { from: string; text: string }, language: Language): Notice {
  const said = withoutLinks(cleanText(text), language).slice(0, 1000);
  return language === "es"
    ? { title: "Respondieron a un mensaje", who: `${writtenPhone(from)}.`, what: `"${said}"`, next: "Respóndele tú: el asistente no contesta mensajes de texto." }
    : { title: "They answered a text", who: `${writtenPhone(from)}.`, what: `"${said}"`, next: "Answer them yourself: the assistant does not answer texts." };
}

export const stoppedText = (business: string, language: Language): string =>
  language === "es" ? `Listo. No recibirás más mensajes de ${business}.` : `Done. You will get no more messages from ${business}.`;

/** The seven days that end the day before `today`. */
export const weekBefore = (today: LocalDate): { from: LocalDate; to: LocalDate } => ({ from: addDays(today, -7), to: addDays(today, -1) });

// ---------------------------------------------------------------- one row for each call

const COLUMNS = {
  en: ["Date", "Time", "Result", "Name", "Phone", "Email", "What happened", "To do", "They said", "Minutes", "Language"],
  es: ["Fecha", "Hora", "Resultado", "Nombre", "Teléfono", "Correo", "Qué pasó", "Qué falta", "Dijo", "Minutos", "Idioma"],
} as const satisfies Record<Language, readonly string[]>;

export function callRow(call: CallRecord, contact: CallFacts["contact"], language: Language, timeZone: string): { columns: readonly string[]; row: Record<string, string | number> } {
  const { report } = call;
  const { date, time } = toLocal(call.startedAt, timeZone);
  const phone = contact.phone ?? call.from;
  const values = [
    date,
    time,
    TITLES[report?.result ?? "nothing"][language],
    cleanText(contact.name ?? ""),
    phone === "" ? WORDS[language].hidden : writtenPhone(phone),
    contact.email ?? "",
    (report?.done ?? []).join(" "),
    (report?.nextSteps ?? []).join(" "),
    report?.reason ?? "",
    Math.round(((call.ended?.durationSeconds ?? 0) / 60) * 10) / 10,
    call.language,
  ];
  const columns = COLUMNS[language];
  return { columns, row: Object.fromEntries(columns.map((column, index) => [column, values[index] ?? ""])) };
}

// ---------------------------------------------------------------- what a chat did

/** For the team: what the written assistant did. The details are the ones that the customer accepted. */
export function chatNotice({ tool, input, output }: { tool: string; input: unknown; output: unknown }, { team: { language }, timeZone }: { team: { language: Language }; timeZone: string }): Notice {
  const asked = input as { name?: string; phone?: string; address?: string; about?: string; visitFor?: string; isUrgent?: boolean };
  const got = output as { code?: string; service?: string; startsAt?: string; summary?: string };
  const isSpanish = language === "es";
  const titles: Record<string, [string, string]> = {
    book_visit: ["New visit by chat", "Nueva visita por chat"],
    change_visit: ["Visit moved by chat", "Visita movida por chat"],
    cancel_visit: ["Visit cancelled by chat", "Visita cancelada por chat"],
    take_message: ["New message by chat", "Nuevo recado por chat"],
    request_human: ["They asked for a person by chat", "Pidió una persona por chat"],
  };
  const [en, es] = titles[tool] ?? titles.request_human!;
  const who = [asked.name, asked.phone === undefined ? undefined : writtenPhone(asked.phone)].filter((part) => part !== undefined).join(", ");
  const requested = asked.visitFor === undefined || asked.about?.includes(asked.visitFor) ? undefined : `${isSpanish ? "Solicita" : "Requested"} ${asked.visitFor}`;
  const what = withoutLinks(cleanText([got.service, asked.address, asked.about ?? got.summary, requested, got.code === undefined ? undefined : `${isSpanish ? "Código" : "Code"} ${got.code}`].filter((part) => part !== undefined).join(". ")), language).slice(0, 700);
  const answer = tool === "request_human" ? (isSpanish ? "Contéstale desde el panel." : "Answer them from the panel.") : isSpanish ? "Respóndele." : "Answer them.";
  const next = tool === "take_message" || tool === "request_human" ? answer : WORDS[language].nothingToDo;
  return {
    title: asked.isUrgent === true ? `${isSpanish ? "URGENTE" : "URGENT"}. ${isSpanish ? es : en}` : isSpanish ? es : en,
    who: who === "" ? (isSpanish ? "Un cliente" : "A customer") : who,
    ...(got.startsAt === undefined ? {} : { when: writtenMoment(toLocal(got.startsAt, timeZone), language) }),
    what: what === "" ? (isSpanish ? "Sin más datos." : "No more details.") : what,
    next,
  };
}
