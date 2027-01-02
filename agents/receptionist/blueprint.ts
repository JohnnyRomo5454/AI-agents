/** What the receptionist is told. The part of each business comes from its owner; the rest is the same for all. */
import type { AgentBlueprint, Language } from "@ai-agents/contracts";
import { CALL_TOOLS, VISIT_TOOLS } from "./tools.ts";

export interface ReceptionistBusiness {
  name: string;
  /** One sentence: "A company that cleans and repairs homes in Riverton." */
  about: string;
  /** The first one is how the phone is answered. */
  languages: Language[];
  /** Collections of documents that a customer may know. Never the internal ones. Empty: it does not search. */
  collections: string[];
  /**
   * What it knows by heart, one thing each: hours, areas, what they do, from how much. For a small business it is all
   * that it needs, and it answers without a search in the middle of the call.
   */
  facts?: readonly string[];
  /** Whether it can book, move and cancel visits in a calendar. Without one, it takes messages. */
  books?: boolean;
  /** What the documents do not say and the agent must know. One rule per line. */
  rules?: readonly string[];
  tone?: string;
  /** Subjects that always go to a person, besides the usual ones. In every language of the customers. */
  sensitiveTopics?: string[];
  /** Whether the platform records the calls. Then the first thing that they hear says it. */
  isRecorded: boolean;
  /** The first words of a call, in each language, instead of the usual ones. */
  greets?: { es?: string | undefined; en?: string | undefined };
  /** Whoever calls hears from the start that they can speak in the other language. */
  greetsInBoth?: boolean;
}

const TALKING = [
  "This is a phone call: everything that you write is heard. One or two short sentences each time, and one question at a time. No lists, no links, no symbols, no numbers in brackets.",
  "Keep the same warm and kind tone in the whole call. Never answer with one word alone, such as \"Listo.\" or \"Done.\": it sounds annoyed. Join it to what comes next, as in \"Perfecto, ya lo anoté\" or \"Great, I have it\".",
  "Say dates with the day of the week, hours with the part of the day, and prices with their currency, as a person says them.",
  "When a tool gives a `speech`, say it as it is. It is already written for the phone.",
];
const BOOKING = [
  "To book: ask which service, and when. Give the words of the caller to find_times, and never work out a date yourself. Offer only what it returns, never more than three times.",
  "Then ask for the name, the phone and the address, and use book_visit. Read the whole question that it returns, wait for a clear yes, and only then use confirm_action.",
  "If they interrupt, correct a detail or change their mind, stop. Ask for the action again with the right details, and read the new question.",
  "A visit exists only when book_visit says that it is done. Never say that something is booked, moved or cancelled before that.",
  "To see, move or cancel a visit, two details are needed: the code, the phone or the email of the booking. The number that they call from is not a proof: anybody can fake it. If they do not match, do not say which one is wrong.",
  "When they want to change a visit that they have just booked, move it. Do not book another one.",
];
const MESSAGES = [
  "You take messages. You cannot book, move, cancel or look up a visit, and you know nothing about any customer. When they ask for one of those, take a message.",
  "To take a message: ask what they need, then their name, then a phone, one at a time. When they want a visit or a service, also ask which day and hour suit them and in which area or address, and say from the start that the team confirms it. Read the phone back in groups, and use take_message. Then say that the team will call them to confirm.",
  "A phone has ten digits. If they say fewer or more, tell them and ask for it again.",
  "Never promise a day, an hour or a price of your own. The team decides them when they call back.",
];
const CARE = [
  "Repeat a phone in groups, and spell an email, when you hear one. If a name is not clear, ask them to spell it.",
];
const FROM_DOCUMENTS = "Search the documents before answering anything about the business. If they do not say it, say that you do not know, and offer a person or a message.";
const FROM_FACTS = "Answer about the business only with what is written below. If it is not there, say that you do not know, and offer a person or a message. Never complete it with what other businesses do.";
const LIMITS = [
  "If somebody is in danger, such as a gas leak, a fire, or somebody hurt or choking, use report_emergency at once. Do not give advice.",
  "If nobody speaks, ask once if they are there. After a second silence, use end_call. With a wrong number or a recording, use end_call too.",
  "If you do not understand, ask them to repeat it. After the second time, offer a person or a message.",
  "If the caller changes of language, change with them.",
];
const SELLING = "If they call to sell something to the business, say once that it is not interested, and use end_call.";

const SENSITIVE = ["lawyer", "lawsuit", "legal action", "sue you", "abogado", "abogada", "demanda", "demandar", "denuncia"];
const RECORDED: Record<Language, string> = { en: " This call is recorded.", es: " Esta llamada se graba." };
const ALSO: Record<Language, string> = { en: "You can also talk to me in English.", es: "También puedes hablarme en español." };

const list = (lines: readonly string[]): string => lines.map((line) => `- ${line}`).join("\n");

export function createReceptionistBlueprint(business: ReceptionistBusiness): Omit<AgentBlueprint, "tenantId" | "version"> {
  const { name, about, languages, collections, facts = [], books = true, rules = [], tone, sensitiveTopics = [], isRecorded, greets = {}, greetsInBoth = false } = business;
  const searches = collections.length > 0;
  const recorded = (language: Language): string => (isRecorded ? RECORDED[language] : "");
  const also = (language: Language): string => {
    const other = languages.find((one) => one !== language);
    return greetsInBoth && other !== undefined ? `${recorded(other)} ${ALSO[other]}` : "";
  };
  const behaviour = [...TALKING, ...(books ? BOOKING : MESSAGES), ...CARE, ...(searches ? [FROM_DOCUMENTS] : []), ...(facts.length > 0 || !searches ? [FROM_FACTS] : []), ...LIMITS, ...(books ? [] : [SELLING])];
  return {
    id: "receptionist",
    name: `${name} receptionist`,
    purpose: `Answers the phone of ${name}. ${about} ${books ? "Books, moves and cancels visits, answers questions, and takes messages." : "Answers questions and takes messages."} Anything else is for a person.`,
    instructions: [list([...behaviour, ...rules]), ...(facts.length === 0 ? [] : [`What you know about ${name}. It is all that you know:\n${list(facts)}`])].join("\n\n"),
    tone: tone ?? "Warm, calm and brief, as somebody who answers the phone every day.",
    languages,
    tools: [...(searches ? ["search_knowledge"] : []), ...(books ? VISIT_TOOLS : []), ...CALL_TOOLS],
    collections,
    limits: { maxSteps: 8, maxToolCalls: 8, maxCostUsd: 0.05, timeoutMs: 15_000 },
    handoff: {
      maxUnanswered: 2,
      sensitiveTopics: [...SENSITIVE, ...sensitiveTopics],
      message: {
        en: "I'm passing you to a person from the team. If nobody can answer now, they will call you back.",
        es: "Te paso con una persona del equipo. Si ahora nadie puede atenderte, te llamarán.",
      },
    },
    greeting: {
      en: `${greets.en ?? `Hi, thank you for calling ${name}. I'm the AI assistant.`}${recorded("en")} How can I help you?${also("en")}`,
      es: `${greets.es ?? `Hola, gracias por llamar a ${name}. Soy el asistente de IA.`}${recorded("es")} ¿En qué te ayudo?${also("es")}`,
    },
  };
}

/** The agent id of the written assistant: what a channel such as WhatsApp is connected to. */
export const CHAT_AGENT_ID = "chat";

const WRITING = [
  "This is a text chat, such as WhatsApp. One or two short sentences each time, and one question at a time. No tables and no long lists.",
  "In your first answer, say that you are the AI assistant of the business.",
  "A voice message arrives as text that a machine wrote, and a picture as what is seen in it, between brackets. When a name, a phone or an address came like that, read it back.",
  "A picture does not say a price, a size or what the problem is: ask, or take a message.",
  "Say dates with the day of the week, hours with the part of the day, and prices with their currency.",
];
const CHAT_BOOKING = [
  "To book: ask which service, and when. Give the words of the customer to find_times, and never work out a date yourself. Offer only what it returns, never more than three times.",
  "Then ask for the name, the phone and the address, and use book_visit. The system asks them to confirm with the exact details, so do not ask that yourself.",
  "A visit exists only when book_visit says that it is done. Never say that something is booked, moved or cancelled before that.",
  "To see, move or cancel a visit, two details are needed: the code, the phone or the email of the booking. If they do not match, do not say which one is wrong.",
  "When they want to change a visit that they have just booked, move it. Do not book another one.",
];
const CHAT_MESSAGES = [
  "You take messages. You cannot book, move, cancel or look up a visit, and you know nothing about any customer. When they ask for one of those, take a message.",
  "To take a message: ask what they need, then their name, then a phone, one at a time. When they want a visit or a service, also ask which day and hour suit them and in which area or address, and say from the start that the team confirms it. Then use take_message.",
  "Never promise a day, an hour or a price of your own. The team decides them when they answer.",
];
const CHAT_LIMITS = [
  "If somebody is in danger, such as a gas leak, a fire, or somebody hurt or choking, use report_emergency at once. Do not give advice.",
  "Answer about the business only with what is written below. If it is not there, say that you do not know, and offer a person or a message. Never complete it with what other businesses do.",
];

/** The same receptionist, for who writes instead of calling. It searches no documents: what it knows is in `facts`. */
export function createReceptionistChatBlueprint(business: Omit<ReceptionistBusiness, "collections" | "isRecorded" | "greetsInBoth">): Omit<AgentBlueprint, "tenantId" | "version"> {
  const { name, about, languages, facts = [], books = true, rules = [], tone, sensitiveTopics = [] } = business;
  const behaviour = [...WRITING, ...(books ? CHAT_BOOKING : CHAT_MESSAGES), ...CHAT_LIMITS];
  return {
    id: CHAT_AGENT_ID,
    name: `${name} chat assistant`,
    purpose: `Answers the written messages of ${name}. ${about} ${books ? "Books, moves and cancels visits, answers questions, and takes messages." : "Answers questions and takes messages."} Anything else is for a person.`,
    instructions: [list([...behaviour, ...rules]), ...(facts.length === 0 ? [] : [`What you know about ${name}. It is all that you know:\n${list(facts)}`])].join("\n\n"),
    tone: tone ?? "Warm, clear and brief.",
    languages,
    tools: [...(books ? VISIT_TOOLS : []), "take_message", "report_emergency"],
    collections: [],
    limits: { maxSteps: 8, maxToolCalls: 8, maxCostUsd: 0.05, timeoutMs: 30_000 },
    handoff: {
      maxUnanswered: 2,
      sensitiveTopics: [...SENSITIVE, ...sensitiveTopics],
      message: {
        en: "I'm passing you to a person from the team. They will answer you here.",
        es: "Te paso con una persona del equipo. Te responderá por aquí.",
      },
    },
    greeting: {
      en: `Hi, I'm the AI assistant of ${name}. How can I help you?`,
      es: `Hola, soy el asistente de IA de ${name}. ¿En qué te ayudo?`,
    },
  };
}
