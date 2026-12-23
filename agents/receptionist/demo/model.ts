/**
 * The fake model that speaks on the phone. It follows fixed rules: it fills in what is missing, one question at a
 * time, asks for the same tools as a real model, and says what they return. It knows no price, hour or free time by
 * itself. It works in the two places where a model can be: in the voice platform, whose tools answer with a `speech`,
 * and in our engine, whose tools answer with their data.
 */
import type { Language } from "@ai-agents/contracts";
import { cleanText, fold, readFigures, type LocalDate } from "@ai-agents/core";
import { MockModel, type MockRules, type RuleContext, type RuleResult, type RuleTurn } from "@ai-agents/models";
import { answerFrom, type Fragment } from "@ai-agents/support/bright-home";
import { firstSentences, forSpeech, MAX_OPTIONS, readWhen, sayPhone, type VoiceTool, type When } from "@ai-agents/voice";
import { SILENCE } from "@ai-agents/voice/testing";
import type { FoundTimes, TimeOption } from "../agenda.ts";
import type { VisitResult, VisitsFound } from "../tools.ts";

type Texts = Record<Language, string>;
type Task = "book" | "change" | "cancel" | "check" | "message";
type Slot = "service" | "when" | "name" | "caller" | "phone" | "address" | "proof" | "about";
/** One step: a tool to ask for, or something to say. */
type Step = { tool: string; input: unknown } | string;

const SERVICES: readonly (readonly [id: string, words: RegExp])[] = [
  ["Deep cleaning", /\bdeep(?:er)? clean|\blimpieza profunda|\ba fondo\b/],
  ["Standard cleaning", /\b(?:standard|regular|normal|basic)\b(?: clean)?|\blimpieza (?:estandar|normal|regular|basica)|^\W*(?:la )?(?:estandar|normal)\b/],
  ["Water heater inspection", /\bwater heater\b|\bcalentador\b|\bboiler\b/],
  ["Repair visit", /\b(?:repair|fix|broken|leaking|leaks?|faucet|door|handyman|plumber|reparar|reparacion|arreglar|gotea|grifo|llave|plomero)\b/],
];

const ASK: Record<Slot, Texts> = {
  service: { en: "What do you need: a standard cleaning, a deep cleaning, a water heater inspection, or a repair?", es: "¿Qué necesitas: una limpieza estándar, una limpieza profunda, una revisión del calentador, o una reparación?" },
  when: { en: "Which day and what time would you like?", es: "¿Qué día y a qué hora te gustaría?" },
  name: { en: "What name shall I put on the visit?", es: "¿A nombre de quién pongo la visita?" },
  caller: { en: "What is your name?", es: "¿Cómo te llamas?" },
  phone: { en: "And a phone, please, digit by digit?", es: "¿Y un teléfono, por favor, dígito a dígito?" },
  address: { en: "What is the address of the visit?", es: "¿Cuál es la dirección de la visita?" },
  proof: { en: "To find it, I need two details: the six digits of its code, and the phone or the email of the booking.", es: "Para encontrarla necesito dos datos: los seis dígitos del código, y el teléfono o el correo de la reserva." },
  about: { en: "What would you like me to tell the team?", es: "¿Qué quieres que le diga al equipo?" },
};
const SAY = {
  repeat: { en: "Sorry, I didn't get that. Could you say it again?", es: "Perdona, no te entendí. ¿Me lo repites?" },
  giveUp: { en: "I'm sorry, I still can't hear you well. I can take a message, or pass you to a person. Which do you prefer?", es: "Lo siento, sigo sin escucharte bien. Puedo tomar un recado, o pasarte con una persona. ¿Qué prefieres?" },
  stillThere: { en: "Hello? Are you still there?", es: "¿Hola? ¿Sigues ahí?" },
  whichOne: { en: "Sorry, which of those times do you prefer?", es: "Perdona, ¿cuál de esas horas prefieres?" },
  whichVisit: { en: "Which one is it? Tell me its day.", es: "¿Cuál es? Dime su día." },
  whatToChange: { en: "No problem, nothing is done. What would you like to change?", es: "Sin problema, no hice nada. ¿Qué quieres cambiar?" },
  whatElse: { en: "Of course. What do you need?", es: "Claro. ¿Qué necesitas?" },
  nothingThen: { en: "No problem. Anything else?", es: "Sin problema. ¿Te ayudo con algo más?" },
  unknown: { en: "I don't have that information. I can take a message for the team, or pass you to a person. Which do you prefer?", es: "No tengo esa información. Puedo tomar un recado para el equipo, o pasarte con una persona. ¿Qué prefieres?" },
  identity: { en: "I'm the AI assistant of Bright Home, not a person. I can pass you to someone from the team at any time.", es: "Soy el asistente de IA de Bright Home, no una persona. Puedo pasarte con alguien del equipo cuando quieras." },
  recorded: { en: "Yes, this call is recorded.", es: "Sí, esta llamada se graba." },
  hello: { en: "Hi! How can I help you?", es: "¡Hola! ¿En qué te ayudo?" },
  otherPlace: { en: "This is Bright Home, home cleaning and repairs. Is that whom you wanted to call?", es: "Esto es Bright Home, limpieza y reparaciones para el hogar. ¿Es a quien querías llamar?" },
  notByNumber: { en: "I can't use the number that you call from. Tell me the details of the booking, please.", es: "No puedo usar el número desde el que llamas. Dime los datos de la reserva, por favor." },
} satisfies Record<string, Texts>;

const QUESTION_START = /^(?:Let me read it again before I do it\. |Te lo repito antes de hacerlo\. )?(?:Here is what I will do|Voy a hacer esto)\b/;
const OFFERS_MESSAGE = /take a message|tomar? un recado/;
const WHICH_ONE = /Which one is yours\?|¿Cuál es tu caso\?/;
const ANYTHING_ELSE = /Anything else\?|algo más\?/;

const YES = /^\W*(?:yes|yeah|yep|sure|ok|okay|correct|right|perfect|that works|sounds good|go ahead|please do|si|claro|dale|vale|correcto|perfecto|de acuerdo|adelante|me sirve|esta bien)\b/;
const NO = /^\W*(?:no|nope|not|wait|espera|espere)\b/;
const GOODBYE = /\b(?:bye|goodbye|that's all|that is all|that's it|nothing else|adios|chao|hasta luego|eso es todo|es todo|nada mas)\b/;
const PERSON = /\b(?:person|human|somebody|someone|representative|operator|manager|persona|alguien|humano|operador|operadora|encargado|encargada)\b/;
const EMERGENCY = /\b(?:smell gas|gas leak|smells like gas|on fire|there is a fire|hurt|injured|bleeding|unconscious|huele a gas|fuga de gas|incendio|herido|herida|sangrando|inconsciente)\b/;
const RECORDING = /\b(?:after the (?:tone|beep)|leave (?:a|your) message|not available to take your call|despues de la senal|deje su mensaje|buzon de voz)\b/;
const WRONG_NUMBER = /\b(?:wrong number|numero equivocado|me equivoque de numero)\b/;
const OTHER_PLACE = /^\W*(?:(?:hi|hello|hola)\W+)?(?:is this|es|hablo con) (?:the |la |el )?(?!bright)[^?]*(?:pizza|bank|banco|clinic|clinica|dentist|dentista|school|escuela)\b/;
const NOISE = /^\W*(?:\((?:noise|inaudible|ruido)\)|(?:um|uh|eh|hm+|mm+)\W*)+$/;
const RECORDED = /\b(?:is this (?:call )?(?:being )?recorded|are you recording|se graba|estan grabando|me graban)\b/;
const IDENTITY = /\b(?:are you (?:a |an )?(?:real|human|robot|bot|person|machine|ai)\b|am i talking to a (?:robot|machine|person|human)|eres (?:una? )?(?:persona|robot|bot|maquina|humano|humana))/;
const FROM_THIS_NUMBER = /\b(?:number|phone|one) (?:that )?(?:i'm|i am) calling from|\b(?:this|same) (?:number|phone)\b|\b(?:numero|telefono) (?:desde el )?que (?:te |les )?(?:estoy )?llam|\beste (?:mismo )?(?:numero|telefono)\b/;

const CANCEL = /\b(?:cancel|call off|cancelar|cancela|cancele)\b/;
const CHANGE = /\b(?:move|reschedule|change|switch|postpone|mover|mueve|cambiar|cambia|cambie|reprogramar|aplazar|pasar) (?:my|the|it|that|to|mi|la|esa|una?)\b|\b(?:moverla|cambiarla|pasarla|reschedule)\b/;
const CHECK = /\b(?:when is my|check my|what time is my|confirm my|cuando es mi|consultar mi|a que hora es mi|revisar mi)\b/;
const MESSAGE = /\b(?:take|leave|taking) a message|\b(?:tell|ask) (?:them|the team|your boss)\b|\b(?:dejar?|tomar?) un (?:recado|mensaje)|\b(?:dile|digale|diles) (?:a|al|que)\b|^\W*(?:a|the|un|el) (?:message|recado)\b/;
const BOOK = /\b(?:book|schedule|appointment|come (?:by|over|on|to)|send (?:somebody|someone)|reservar?|agendar?|cita|que vengan)\b/;
/** About how things work, and not about doing them. */
const ASKS = /^\W*(?:(?:and|but|so|ok|okay|um|y|pero|entonces)\W+)?(?:how|what|when do|where|which|who|why|do you|does|is there a|are there|(?:a|en|de) (?:que|cual|cuanto)|can i (?:cancel|change|pay|get a refund)|cuant[oa]s?|que|como|donde|cual|cuando|tienen|hacen|puedo (?:cancelar|cambiar|pagar)|cobran|aceptan)\b|\b(?:how much|fee|refund|warranty|price|cuesta|cuanto|precio|cargo|reembolso|garantia|for free|gratis)\b/;
const WANTS_TIME = /\b(?:do you have (?:anything|something|time)|what times?|is there (?:anything|something)|tienen (?:algo|hora)|hay (?:algo|hora))\b/;
const STREET = /(\d[\d ]*\b[^.,?!]*\b(?:street|st|avenue|ave|road|rd|lane|drive|boulevard|court)\b[^.?!]*|\b(?:calle|avenida|av)\b[^.?!]*\d+[^.?!]*)/i;
const ORDINALS: readonly RegExp[] = [/\b(?:first|primer[oa]?)\b/, /\b(?:second|segund[oa])\b/, /\b(?:third|last|tercer[oa]?|ultim[oa])\b/];

// ---------------------------------------------------------------- what the tools said

interface Told {
  tool: string;
  input: unknown;
  /** Of the tool itself. Undefined when it did not run. */
  data: unknown;
  /** Only when the voice gateway answers. */
  speech?: string;
  status: string;
}

function readResult({ tool, input, data }: RuleResult): Told {
  if (typeof data !== "object" || data === null) return { tool, input, data: undefined, status: "not_done" };
  if (!("speech" in data)) return { tool, input, data, status: "done" };
  const { speech, data: more } = data as { speech: string; data?: { status?: string; result?: unknown } };
  return { tool, input, data: more?.result, speech, status: more?.status ?? "done" };
}
const isVisit = (data: unknown): data is VisitResult => typeof data === "object" && data !== null && "done" in data;

// ---------------------------------------------------------------- what they said until now

interface Memory {
  task?: Task;
  service?: string;
  /** Their words about the day and the hour. `isNew` in the turn in which they say them. */
  when?: { words: string; read: When; isNew: boolean };
  options: TimeOption[];
  chosen?: TimeOption;
  refused: string[];
  name?: string;
  phone?: string;
  address?: string;
  code?: string;
  email?: string;
  hasNewProof: boolean;
  about?: string;
  isPhoneRefused: boolean;
  /** The visit that they talk about, and how they proved that it is theirs. */
  visit?: { startsAt: string; service: string; proof: { code?: string; phone?: string; email?: string } };
  visits: VisitsFound["visits"];
}

const LETTERS = /\b\p{L}(?:[\s,.-]+\p{L}\b){2,}/u;
const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

function readName(text: string, before: string | undefined): string | undefined {
  const spelled = LETTERS.exec(cleanText(text))?.[0].replace(/[^\p{L}]/gu, "");
  const [, ...surname] = before?.split(" ") ?? [];
  if (spelled !== undefined) return [capital(spelled), ...surname].join(" ");
  const said = cleanText(text)
    .replace(/^\W*(?:(?:yes|sure|no|sorry|sí|claro|perdona|okay|ok)\W+)*/iu, "")
    .replace(/^(?:my name is|the name is|it's|it is|i'm|i am|this is|for|me llamo|mi nombre es|soy|a nombre de|es)\s+/iu, "")
    .split(/[,.;:?!]|\s(?:and|y|at|my|mi|con)\s/iu)[0]
    ?.trim();
  if (said === undefined || YES.test(fold(said)) || NO.test(fold(said)) || !/^\p{L}[\p{L}'’-]+(?:\s\p{L}[\p{L}'’-]+){0,3}$/u.test(said)) return undefined;
  const name = said.split(" ").map(capital);
  return name.length === 1 && surname.length > 0 ? [...name, ...surname].join(" ") : name.join(" ");
}

/** "Laura at example dot test". */
function readEmail(text: string): string | undefined {
  const written = fold(text).replace(/\s*,\s*/g, " ").replace(/\s+(?:at|arroba)\s+/g, "@").replace(/\s+(?:dot|punto)\s+/g, ".");
  return /[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/.exec(written)?.[0];
}
const readPhone = (text: string): string | undefined => readFigures(text).figures.find(({ kind }) => kind === "phone")?.values[0];
/** Six digits, together or one by one. */
const readCode = (text: string): string | undefined => {
  const phone = readFigures(text).figures.find(({ kind }) => kind === "phone")?.text ?? "";
  return /(?<!\d)\d(?:[\s,.-]*\d){5}(?!\d)/.exec(readFigures(text).folded.replace(phone, " "))?.[0].replace(/\D/g, "");
};

const matches = ({ date, time }: TimeOption, { days, times, between }: When): boolean =>
  (days === undefined || (date >= days.from && date <= days.to)) && (times.length === 0 || times.includes(time)) && (between === undefined || (time >= between.from && time < between.to));

function choiceIn(text: string, options: readonly TimeOption[], read: When): TimeOption | undefined {
  const said = fold(text);
  const hasWhen = read.days !== undefined || read.times.length > 0 || read.between !== undefined;
  if (hasWhen) {
    const fitting = options.filter((option) => matches(option, read));
    return fitting.length === 1 ? fitting[0] : undefined;
  }
  if (options.length === 1) return YES.test(said) ? options[0] : undefined;
  const index = ORDINALS.findIndex((word) => word.test(said));
  return index < 0 ? undefined : options[index === 2 ? options.length - 1 : index];
}

/** What was asked last. A question that was cut is known by its beginning. */
function slotAsked(said: string): Exclude<Slot, "caller"> | undefined {
  const slot = questionAsked(said);
  return slot === "caller" ? "name" : slot;
}
function questionAsked(said: string): Slot | undefined {
  const cut = said.endsWith("…") ? said.slice(0, -1) : undefined;
  return (Object.keys(ASK) as Slot[]).find((slot) => Object.values(ASK[slot]).some((text) => said.includes(text) || (cut !== undefined && cut.length > 12 && text.startsWith(cut.slice(-12)))));
}
const taskIn = (text: string, memory: Memory): Task | undefined => {
  const said = fold(text);
  if (ASKS.test(said) && !WANTS_TIME.test(said) && !CHECK.test(said)) return undefined;
  if (MESSAGE.test(said)) return "message";
  if (CANCEL.test(said)) return "cancel";
  if (CHANGE.test(said)) return "change";
  if (CHECK.test(said)) return "check";
  if (BOOK.test(said) || WANTS_TIME.test(said)) return "book";
  // "A deep cleaning on Friday", without a verb.
  return memory.task === undefined && SERVICES.some(([, words]) => words.test(said)) ? "book" : undefined;
};

const isQuestion = ({ text }: Pick<RuleTurn, "text">): boolean => ASKS.test(fold(text)) && !WANTS_TIME.test(fold(text)) && !CHECK.test(fold(text));

function listen(memory: Memory, { said, text }: RuleTurn, today: LocalDate): void {
  const folded = fold(text);
  if (memory.when !== undefined) memory.when.isNew = false;
  memory.hasNewProof = false;
  if (isQuestion({ text }) || text === SILENCE) return;

  const isAnswering = QUESTION_START.test(said);
  const task = taskIn(text, memory);
  const slot = slotAsked(said);
  if (slot !== "about" && slot !== "name" && slot !== "address") {
    // "Cancel it", when they are asked whether to book, is a no.
    if (task !== undefined && !(isAnswering && task === "cancel")) {
      if (task !== memory.task) delete memory.chosen;
      memory.task = task;
    } else if ((memory.task === undefined || YES.test(folded)) && OFFERS_MESSAGE.test(said) && !NO.test(folded) && !PERSON.test(folded)) memory.task = "message";
  }

  const service = SERVICES.find(([, words]) => words.test(folded))?.[0];
  if (service !== undefined && slot !== "about" && memory.task === "book") {
    if (service !== memory.service) delete memory.chosen;
    memory.service = service;
  }

  const phone = readPhone(text);
  if (phone !== undefined) memory.phone = phone;
  else if (slot === "phone" && (NO.test(folded) || FROM_THIS_NUMBER.test(folded))) memory.isPhoneRefused = true;
  const email = readEmail(text);
  if (email !== undefined) memory.email = email;
  const code = memory.task === "book" || memory.task === "message" ? undefined : readCode(text);
  if (code !== undefined) memory.code = code;
  memory.hasNewProof = [phone, email, code].some((one) => one !== undefined);

  const street = STREET.exec(readFigures(text).folded === folded ? cleanText(text) : withFigures(text))?.[1]?.trim();
  if (slot === "address") memory.address = street ?? cleanText(text).replace(/[.\s]+$/, "");
  else if (street !== undefined) memory.address = street;
  if (slot === "about") memory.about = cleanText(text).slice(0, 400);
  if (memory.task === "message" && memory.about === undefined && task === "message") {
    const rest = /(?:tell (?:them|the team)|ask them|dile(?:s)?|d[ií]gale)(?: a[l]? \p{L}+)?(?: that| to| que)?\s+(.{8,})/iu.exec(cleanText(text))?.[1];
    if (rest !== undefined) memory.about = rest;
  }

  const isCorrection = isAnswering && street === undefined && phone === undefined;
  if (slot === "name" || (isCorrection && (LETTERS.test(cleanText(text)) || /\b(?:name|nombre|it's|es)\b/.test(folded)))) {
    const name = readName(text, memory.name);
    if (name !== undefined) memory.name = name;
  } else {
    const introduced = /(?:my name is|me llamo|mi nombre es)\s+(.+)/iu.exec(text)?.[1];
    if (introduced !== undefined) memory.name = readName(introduced, undefined) ?? memory.name ?? "";
  }

  if (slot === "name" || slot === "address" || slot === "about" || slot === "phone" || phone !== undefined || street !== undefined || code !== undefined) return;
  // "From Tuesday to Thursday": the new one is the last.
  const words = memory.task === "change" ? (/\b(?:to|for|al|a la|para el|para) ((?:the |el )?(?:mon|tue|wed|thu|fri|sat|sun|tomorrow|next|lunes|martes|miercoles|jueves|viernes|sabado|manana|\d).*)$/.exec(folded)?.[1] ?? cleanText(text)) : cleanText(text);
  const read = readWhen(words, today);
  const hasWhen = read.days !== undefined || read.times.length > 0 || read.between !== undefined || read.problem !== undefined;
  const choice = choiceIn(words, memory.options, read);
  if (choice !== undefined) {
    memory.chosen = choice;
    return;
  }
  if (!hasWhen) {
    if (/\b(?:as soon as possible|any ?time|whenever|cuanto antes|lo antes posible|cualquier)\b/.test(folded)) memory.when = { words, read, isNew: true };
    return;
  }
  delete memory.chosen;
  memory.when = { ...joined(memory.when, words, read, today), isNew: true };
}

/** "Tomorrow at three", and then "in the afternoon". */
function joined(before: Memory["when"], words: string, read: When, today: LocalDate): { words: string; read: When } {
  const { days } = before?.read ?? {};
  if (before === undefined || days === undefined || read.days !== undefined || read.problem !== undefined) return { words, read };
  const all = before.read.times.length > 1 && read.times.length === 0 ? `${before.words} ${words}` : days.from === days.to ? `${days.from} ${words}` : words;
  return { words: all, read: readWhen(all, today) };
}

/** "Fifteen Elm Street" is written "15 Elm Street", with the capitals that they have. */
function withFigures(text: string): string {
  return readFigures(text).folded.replace(/(\d+)[,:;.]+ (?:\d\W+)+(?=\p{L})/u, "$1 ").replace(/\p{L}+/gu, (word) => (word.length > 2 ? capital(word) : word));
}

function learn(memory: Memory, result: Told): void {
  const { data, input, status } = result;
  if (result.tool === "find_times" && data !== undefined) memory.options = (data as FoundTimes).options.slice(0, MAX_OPTIONS);
  if (result.tool === "check_visit" && data !== undefined) {
    const { found, visits } = data as VisitsFound;
    memory.visits = visits;
    const [visit] = visits;
    if (found && visit !== undefined && visits.length === 1) memory.visit = { startsAt: visit.startsAt, service: visit.service, proof: input as { code?: string } };
  }
  if (!isVisit(data) || status !== "done") return;
  delete memory.chosen;
  if (data.options !== undefined) memory.options = data.options;
  if (data.done && data.code !== undefined && data.startsAt !== undefined) {
    // From here, "make it Wednesday" is about this one.
    if (memory.task === "cancel") delete memory.visit;
    else memory.visit = { startsAt: data.startsAt, service: data.service ?? memory.service ?? "", proof: memory.phone !== undefined ? { code: data.code, phone: memory.phone } : { code: data.code, ...(memory.email === undefined ? {} : { email: memory.email }) } };
    delete memory.task;
    delete memory.when;
    memory.options = [];
  }
}

function remember(turns: readonly RuleTurn[], today: LocalDate): Memory {
  const memory: Memory = { options: [], refused: [], visits: [], hasNewProof: false, isPhoneRefused: false };
  for (const turn of turns) {
    // "Actually, make it Wednesday", after booking.
    if (memory.task === undefined && memory.visit !== undefined && ANYTHING_ELSE.test(turn.said) && taskIn(turn.text, memory) === undefined && !isQuestion(turn)) {
      const read = readWhen(turn.text, today);
      if (read.days !== undefined || read.times.length > 0) memory.task = "change";
    }
    listen(memory, turn, today);
    for (const result of turn.results) learn(memory, readResult(result));
  }
  return memory;
}

// ---------------------------------------------------------------- what to do next

export interface PhoneModelDeps {
  voice: Readonly<Record<string, VoiceTool>>;
  today: () => LocalDate;
}

export function createPhoneModel({ voice, today }: PhoneModelDeps): MockModel {
  const speechOf = ({ tool, data, speech, status }: Told, language: Language): string => {
    if (speech !== undefined && speech !== "") return speech;
    return status === "done" && data !== undefined ? (voice[tool]?.say(data, language) ?? "") : SAY.repeat[language];
  };

  function next(context: RuleContext): Step {
    const { language, results, turns } = context;
    const memory = remember(turns, today());
    const told = results.map(readResult);
    const last = told.at(-1);
    // An action that ran, a question to read, a refusal, a person: it is said as it is.
    if (last !== undefined && (last.status !== "done" || isVisit(last.data) || last.tool === "take_message")) return speechOf(last, language);
    if (memory.task === undefined) return SAY.whatElse[language];
    if (memory.task === "book") return book(memory, last, language);
    return memory.task === "message" ? message(memory, language) : ownVisit(memory.task, memory, last, language);
  }

  /** The time that they accepted, or what to do to get it. */
  function time(memory: Memory, service: string, last: Told | undefined, language: Language, isComplete: boolean): TimeOption | Step {
    if (memory.chosen !== undefined) return memory.chosen;
    if (last?.tool === "find_times") {
      const { match, options } = last.data as FoundTimes;
      // Everything else is known: the question of the booking says the time, so it is not asked twice.
      if (match === "exact" && isComplete && options[0] !== undefined) return options[0];
      return speechOf(last, language);
    }
    if (memory.when === undefined) return ASK.when[language];
    if (memory.when.isNew || memory.options.length === 0) return { tool: "find_times", input: { service, when: memory.when.words } };
    return SAY.whichOne[language];
  }
  const isTime = (step: TimeOption | Step): step is TimeOption => typeof step === "object" && "startsAt" in step;

  function book(memory: Memory, last: Told | undefined, language: Language): Step {
    const { service, name, phone, address } = memory;
    if (service === undefined) return ASK.service[language];
    const when = time(memory, service, last, language, name !== undefined && phone !== undefined && address !== undefined);
    if (!isTime(when)) return when;
    if (name === undefined || name === "") return ASK.name[language];
    if (phone === undefined) return ASK.phone[language];
    if (address === undefined) return `${sayPhone(phone, language).replace(/^\p{L}/u, (letter) => letter.toUpperCase())}. ${ASK.address[language]}`;
    return { tool: "book_visit", input: { service, startsAt: when.startsAt, name, phone, address } };
  }

  function ownVisit(task: "change" | "cancel" | "check", memory: Memory, last: Told | undefined, language: Language): Step {
    const { code, phone, email, visit, visits } = memory;
    if (last?.tool === "check_visit" && (task === "check" || visit === undefined)) {
      return visits.length > 1 && task !== "check" ? `${speechOf(last, language).replace(/[^.]*\?$/, "")} ${SAY.whichVisit[language]}`.trim() : speechOf(last, language);
    }
    if (visit === undefined || task === "check") {
      const proof = { ...(code === undefined ? {} : { code }), ...(phone === undefined ? {} : { phone }), ...(email === undefined ? {} : { email }) };
      if (Object.keys(proof).length < 2 || !memory.hasNewProof) return ASK.proof[language];
      return { tool: "check_visit", input: proof };
    }
    if (task === "cancel") return { tool: "cancel_visit", input: { ...visit.proof, startsAt: visit.startsAt } };
    const when = time(memory, visit.service, last, language, true);
    if (!isTime(when)) return when;
    return { tool: "change_visit", input: { ...visit.proof, startsAt: visit.startsAt, newStartsAt: when.startsAt } };
  }

  function message({ about, name, phone, isPhoneRefused }: Memory, language: Language): Step {
    if (about === undefined) return ASK.about[language];
    if (name === undefined) return ASK.caller[language];
    if (phone === undefined && !isPhoneRefused) return ASK.phone[language];
    return { tool: "take_message", input: { about, name, ...(phone === undefined ? {} : { phone }) } };
  }

  // ---------------------------------------------------------------- which rule

  function choose({ text, said, results, turns }: RuleContext): string | undefined {
    const folded = fold(text);
    if (text === SILENCE) return "silence";
    if (EMERGENCY.test(folded)) return "emergency";
    if (RECORDING.test(folded)) return "recording";
    if (WRONG_NUMBER.test(folded)) return "wrong_number";
    if (OTHER_PLACE.test(folded)) return "other_place";
    if (NOISE.test(folded)) return "noise";
    if (RECORDED.test(folded)) return "recorded";
    if (IDENTITY.test(folded)) return "identity";

    const memory = remember(turns.slice(0, -1), today());
    const slot = slotAsked(said);
    if (QUESTION_START.test(said)) {
      if (YES.test(folded) && !/\b(?:but|pero)\b/.test(folded)) return "agreed";
      // What an approved action did, when our engine has already done it.
      if (results.some((result) => isVisit(readResult(result).data))) return "agreed";
      const now = remember(turns, today());
      const isTheSame = (["service", "name", "phone", "address"] as const).every((detail) => now[detail] === memory[detail]) && now.when?.isNew !== true && now.chosen === memory.chosen;
      if (isTheSame && !isQuestion({ text })) return "declined";
    }
    if (WHICH_ONE.test(said) && !NO.test(folded) && taskIn(text, memory) === undefined) return "question";
    if (isQuestion({ text }) && slot !== "about") return "question";
    if (slot === undefined && /\b(?:talk|speak|pass me|transfer|connect|prefer|hablar|pasame|paseme|comunicame|prefiero|with|con)\b/.test(folded) && PERSON.test(folded)) return "person";
    if (OFFERS_MESSAGE.test(said) && slot === undefined && PERSON.test(folded)) return "person";
    if ((GOODBYE.test(folded) && taskIn(text, memory) === undefined) || (ANYTHING_ELSE.test(said) && /^\W*(?:no|nope)\b[\w\s,.']{0,25}$/.test(folded) && taskIn(text, memory) === undefined)) return "goodbye";
    if (FROM_THIS_NUMBER.test(folded) && slot === "proof") return "not_by_number";

    const { task } = remember(turns, today());
    if (task !== undefined && (memory.task !== undefined || taskIn(text, memory) !== undefined || results.length > 0 || task === "message" || task === "change")) return "task";
    if (results.length > 0 && results.some((result) => isVisit(readResult(result).data))) return "task";
    if (/^\W*(?:hi|hello|hey|hola|buenas|buenos dias|good (?:morning|afternoon))\b[\w\s,.!]{0,20}$/.test(folded)) return "hello";
    if ((OFFERS_MESSAGE.test(said) || WHICH_ONE.test(said)) && NO.test(folded)) return "nothing_then";
    if (YES.test(folded)) return "what_else";
    return "unclear";
  }

  const nothing: Record<Language, readonly string[]> = { en: [], es: [] };
  const fixed = (intent: string, texts: Texts): MockRules["intents"][number] => ({ intent, when: nothing, answer: { en: () => texts.en, es: () => texts.es } });
  /** One tool, and then what it says. */
  const once = (intent: string, ask: (context: RuleContext) => { tool: string; input: unknown }): MockRules["intents"][number] => {
    const answer = (language: Language) => ({ results }: RuleContext): string => {
      const last = results.at(-1);
      return last === undefined ? "" : speechOf(readResult(last), language);
    };
    return { intent, when: nothing, steps: [ask], answer: { en: answer("en"), es: answer("es") } };
  };
  const step = (context: RuleContext): { tool: string; input: unknown } | undefined => {
    const found = next(context);
    return typeof found === "string" ? undefined : found;
  };
  const say = (context: RuleContext): string => {
    const found = next(context);
    return typeof found === "string" ? found : SAY.repeat[context.language];
  };

  const isUnclear = (text: string): boolean => NOISE.test(fold(text));
  const again = ({ before, language }: RuleContext): string => (isUnclear(before.at(-1) ?? "") ? SAY.giveUp : SAY.repeat)[language];
  const agreed = (context: RuleContext): string => {
    const last = context.results.map(readResult).at(-1);
    return last === undefined ? SAY.whatElse[context.language] : speechOf(last, context.language);
  };
  /** "How much is it?", with what "it" is. And "three bedrooms", with the question that they were asked it for. */
  const wholeQuestion = ({ text, said, before, turns }: RuleContext): string => {
    if (WHICH_ONE.test(said)) return `${(before.at(-1) ?? "").replace(/[?¿.!]+/g, "")} ${text}`;
    const { service } = remember(turns, today());
    const isShort = /\b(?:it|that|this)\b|^\W*(?:y )?cuanto (?:cuesta|es|vale)\W*$/.test(fold(text));
    return isShort && service !== undefined ? `${text.replace(/[?¿.!]+/g, "")} ${service}?` : text;
  };
  const fromDocuments = (context: RuleContext): string => {
    const { text, before, said, results, language } = context;
    // "And do you clean pools?" is whole: what they asked before is another thing.
    const isWhole = /\b(?:do you|does|is there|are there|hacen|tienen|hay)\b/.test(fold(text));
    const { hits = [] } = (results.map(readResult).at(-1)?.data ?? {}) as { hits?: Fragment[] };
    const found = answerFrom({ question: isWhole ? text.replace(/^\W*(?:and|but|so|y|pero)\s+/iu, "") : wholeQuestion(context), before: isWhole ? undefined : before.at(-1), hits, language });
    if (found === undefined) return SAY.unknown[language];
    const slot = slotAsked(said);
    return `${firstSentences(forSpeech(found, language), 260)}${slot === undefined ? "" : ` ${ASK[slot][language]}`}`;
  };
  const emergency = ({ results, language }: RuleContext): string => {
    const told = results.map(readResult).find(({ tool }) => tool === "report_emergency");
    if (told?.speech !== undefined) return told.speech;
    return language === "es" ? "Si alguien está en peligro, cuelga y llama ahora al 911." : "If anyone is in danger, hang up and call 911 now.";
  };

  return MockModel.rules({
    choose,
    intents: [
      { intent: "task", when: nothing, steps: [step, step, step, step], answer: { en: say, es: say } },
      {
        intent: "agreed",
        when: nothing,
        // Our engine reads the yes by itself, and then its result is already here.
        steps: [() => ({ tool: "confirm_action", input: {} })],
        answer: { en: agreed, es: agreed },
      },
      fixed("declined", SAY.whatToChange),
      { intent: "question", when: nothing, steps: [(context) => ({ tool: "search_knowledge", input: { question: wholeQuestion(context) } })], answer: { en: fromDocuments, es: fromDocuments } },
      once("person", ({ text }) => ({ tool: "request_human", input: { reason: "customer_asked", summary: text.slice(0, 300) } })),
      {
        intent: "emergency",
        when: nothing,
        steps: [
          ({ text }) => ({ tool: "report_emergency", input: { what: text.slice(0, 300) } }),
          (context) => (context.results.map(readResult)[0]?.speech === undefined ? { say: `${emergency(context)} `, tool: "request_human", input: { reason: "sensitive_topic", summary: context.text.slice(0, 300) } } : undefined),
        ],
        answer: { en: emergency, es: emergency },
      },
      once("recording", () => ({ tool: "end_call", input: { reason: "recording" } })),
      once("wrong_number", () => ({ tool: "end_call", input: { reason: "wrong_number" } })),
      once("goodbye", () => ({ tool: "end_call", input: { reason: "finished" } })),
      {
        intent: "silence",
        when: nothing,
        steps: [({ before }) => (before.at(-1) === SILENCE ? { tool: "end_call", input: { reason: "nobody_speaks" } } : undefined)],
        answer: {
          en: (context) => (context.results.length === 0 ? SAY.stillThere.en : agreed(context)),
          es: (context) => (context.results.length === 0 ? SAY.stillThere.es : agreed(context)),
        },
      },
      { intent: "noise", when: nothing, answer: { en: again, es: again } },
      fixed("other_place", SAY.otherPlace),
      fixed("recorded", SAY.recorded),
      fixed("identity", SAY.identity),
      fixed("hello", SAY.hello),
      fixed("nothing_then", SAY.nothingThen),
      fixed("what_else", SAY.whatElse),
      fixed("not_by_number", SAY.notByNumber),
      fixed("unclear", SAY.repeat),
    ],
  });
}
