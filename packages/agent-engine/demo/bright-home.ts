import type { AgentBlueprint, TenantId } from "@ai-agents/contracts";
import type { MockRules, RuleContext } from "@ai-agents/models";
import { z } from "zod";
import { defineTool } from "../src/index.ts";

/** Bright Home is an invented cleaning company. */

export const blueprint: AgentBlueprint = {
  id: "front-desk",
  version: 1,
  tenantId: "bright-home" as TenantId,
  name: "Bright Home assistant",
  purpose: "Answers questions about visits and books them. Anything else is for a person.",
  instructions: "Visits last two hours.",
  tone: "Friendly and short.",
  languages: ["en", "es"],
  tools: ["find_slots", "book_visit"],
  collections: [],
  limits: { maxSteps: 6, maxToolCalls: 8, maxCostUsd: 0.05, timeoutMs: 10_000 },
  handoff: {
    maxUnanswered: 2,
    sensitiveTopics: ["legal"],
    message: { en: "A person from the team will write to you here.", es: "Una persona del equipo te escribirá por aquí." },
  },
  greeting: {
    en: "Hi! I am the AI assistant of Bright Home. How can I help you?",
    es: "¡Hola! Soy el asistente de IA de Bright Home. ¿En qué te ayudo?",
  },
};

interface Visit {
  code: string;
  time: string;
}

const freeTimes = ["09:00", "15:00", "17:00"];
export const calendar: Visit[] = [];

export const tools = [
  defineTool({
    name: "find_slots",
    description: "Free times on Tuesday.",
    input: z.object({}),
    effect: "read",
    approval: "none",
    run: async () => freeTimes.filter((time) => !calendar.some((visit) => visit.time === time)),
  }),
  defineTool({
    name: "book_visit",
    description: "Books a visit on Tuesday. The customer confirms the exact details before it happens.",
    input: z.object({ time: z.string() }),
    effect: "external",
    approval: "customer",
    describe: ({ time }, language) =>
      language === "es" ? `reservar una visita el martes a las ${time}` : `book a visit on Tuesday at ${time}`,
    run: async ({ time }): Promise<Visit> => {
      const visit = { code: `BH-${calendar.length + 1}`, time };
      calendar.push(visit);
      return visit;
    },
  }),
];

/** "at 3" and "a las 5" as the calendar writes them. */
function timeIn(text: string): string | undefined {
  const written = /\d{1,2}/.exec(text)?.[0];
  if (written === undefined) return undefined;
  const hour = Number(written);
  return `${String(hour < 8 ? hour + 12 : hour).padStart(2, "0")}:00`;
}

const lastResult = ({ results }: RuleContext): unknown => results.at(-1)?.data;
const slotsIn = (context: RuleContext): string => (lastResult(context) as string[]).join(", ");
const visitIn = (context: RuleContext): Visit => lastResult(context) as Visit;

export const rules: MockRules = {
  intents: [
    {
      intent: "slots",
      when: { en: ["free", "available"], es: ["libre", "disponible"] },
      steps: [() => ({ tool: "find_slots", input: {} })],
      answer: {
        en: (context) => `On Tuesday we have ${slotsIn(context)}.`,
        es: (context) => `El martes tenemos ${slotsIn(context)}.`,
      },
    },
    {
      intent: "book",
      when: { en: ["book", "but at"], es: ["reservar", "pero a las"] },
      steps: [
        ({ text }) => {
          const time = timeIn(text);
          return time === undefined ? undefined : { tool: "book_visit", input: { time } };
        },
      ],
      answer: { en: () => "At what time?", es: () => "¿A qué hora?" },
    },
    {
      intent: "confirmed",
      when: { en: ["yes"], es: ["si"] },
      answer: {
        en: (context) => `Booked for Tuesday at ${visitIn(context).time}. Your code is ${visitIn(context).code}.`,
        es: (context) => `Reservado para el martes a las ${visitIn(context).time}. Tu código es ${visitIn(context).code}.`,
      },
    },
    {
      intent: "declined",
      when: { en: ["no"], es: ["no"] },
      answer: { en: () => "All right, nothing was booked.", es: () => "De acuerdo, no reservé nada." },
    },
  ],
};
