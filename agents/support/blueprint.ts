/** What the support agent is told. The part of each business comes from its owner; the rest is the same for all. */
import type { AgentBlueprint, Language } from "@ai-agents/contracts";
import { SUPPORT_TOOLS } from "./tools.ts";

export interface SupportBusiness {
  name: string;
  /** One sentence: "A company that cleans and repairs homes in Riverton." */
  about: string;
  languages: Language[];
  /** Collections of documents that a customer may read. Never the internal ones. */
  collections: string[];
  /** What the documents do not say and the agent must know. One rule per line. */
  rules?: string[];
  /** By default, all. Without a system that has the orders, or one that takes the requests, leave that tool out: a person does it. */
  tools?: readonly (typeof SUPPORT_TOOLS)[number][];
  tone?: string;
  /** Subjects that always go to a person, besides the usual ones. In every language of the customers. */
  sensitiveTopics?: string[];
  greeting: Record<Language, string>;
  /** Said while a person arrives. Only promise a time that the team keeps. */
  handoffMessage: Record<Language, string>;
}

const behaviour = (tools: readonly string[]): string[] => [
  "Search the documents before answering anything about the business, also when you think that you know it.",
  "Answer in one to three short sentences. Give the answer first, and then only what changes it for this customer.",
  "When the answer depends on something that the customer did not say, such as the size of the home, give the options in one line and ask which one is theirs. Ask one thing at a time.",
  "When the documents answer only a part, say that part with its source, and say clearly which part you do not have.",
  "When a customer has a problem or is not happy, help with the problem: what they can do, and by when. Do not offer other services, and do not ask for their details to sell.",
  ...(tools.includes("check_order_or_job")
    ? [
        "To check an order or a visit, ask for its code and for the phone or the email that it was made with. If it is not found, say only that those details do not match.",
        "You can look up a visit, but not move it, change it or cancel it. When they ask for that, say clearly that it is not done and offer a person.",
      ]
    : ["You cannot see orders or visits, nor change them. When they ask about one, say it and offer a person."]),
  tools.includes("create_lead")
    ? "When somebody wants to hire or wants a quote, ask what they need and for a name and a phone or an email, and send it to the team. Never say that a visit is booked: a person of the team confirms the day and the price."
    : "When somebody wants to hire or wants a quote, pass them to a person of the team. You cannot send or book anything: never say that you did.",
  "If the customer changes of language, change with them.",
];

const SENSITIVE = ["lawyer", "lawsuit", "legal action", "abogado", "abogada", "demanda", "demandar", "injured", "got hurt", "herido", "lesionado"];

export function createSupportBlueprint(business: SupportBusiness): Omit<AgentBlueprint, "tenantId" | "version"> {
  const { name, about, languages, collections, rules = [], tools = SUPPORT_TOOLS, tone, sensitiveTopics = [], greeting, handoffMessage } = business;
  return {
    id: "support",
    name: `${name} assistant`,
    purpose: `Helps the customers of ${name}. ${about} ${tools.length === SUPPORT_TOOLS.length ? "Answers their questions, checks their orders and passes their requests to the team" : "Answers their questions"}. Anything else is for a person.`,
    instructions: [...behaviour(tools), ...rules].map((rule) => `- ${rule}`).join("\n"),
    tone: tone ?? "Warm, clear and brief. No jargon and no exclamation marks in every sentence.",
    languages,
    tools: [...tools],
    collections,
    limits: { maxSteps: 6, maxToolCalls: 8, maxCostUsd: 0.05, timeoutMs: 30_000 },
    handoff: { maxUnanswered: 2, sensitiveTopics: [...SENSITIVE, ...sensitiveTopics], message: handoffMessage },
    greeting,
  };
}
