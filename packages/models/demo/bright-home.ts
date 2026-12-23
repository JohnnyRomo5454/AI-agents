import type { ModelTool } from "@ai-agents/contracts";
import type { MockRules, RuleContext } from "../src/index.ts";

/** Bright Home is an invented cleaning company. The rules know no price or time: they read them from the tools. */

interface Service {
  service: string;
  usd: number;
}

const prices: readonly Service[] = [
  { service: "standard cleaning", usd: 120 },
  { service: "deep cleaning", usd: 210 },
];
const slots: Readonly<Record<string, readonly string[]>> = { tuesday: ["09:00", "15:00"], wednesday: [] };

export const tools: ModelTool[] = [
  { name: "get_prices", description: "Price list of the business.", inputSchema: { type: "object", properties: {} } },
  {
    name: "find_slots",
    description: "Free times on a day of the week.",
    inputSchema: { type: "object", properties: { day: { type: "string" } }, required: ["day"] },
  },
];

export function runTool(name: string, input: unknown): string {
  if (name === "get_prices") return JSON.stringify(prices);
  const { day } = input as { day: string };
  return JSON.stringify(slots[day] ?? []);
}

const DAYS = [
  { day: "tuesday", words: /tuesday|martes/i },
  { day: "wednesday", words: /wednesday|mi[eé]rcoles/i },
];

const priceList = ({ results }: RuleContext): string =>
  (results[0]?.data as Service[]).map(({ service, usd }) => `${service} $${usd}`).join(", ");

/** Undefined when no day was asked for, so nothing was looked up. */
const freeTimes = ({ results }: RuleContext): string[] | undefined => results[0]?.data as string[] | undefined;

export const rules: MockRules = {
  intents: [
    {
      intent: "prices",
      when: { en: ["how much", "price", "cost"], es: ["cuanto cuesta", "precio", "precios"] },
      steps: [() => ({ tool: "get_prices", input: {} })],
      answer: {
        en: (context) => `Our prices: ${priceList(context)}.`,
        es: (context) => `Nuestros precios: ${priceList(context)}.`,
      },
    },
    {
      intent: "slots",
      when: { en: ["free", "available", "come on"], es: ["horario", "disponible", "pueden venir"] },
      steps: [
        ({ text }) => {
          const found = DAYS.find(({ words }) => words.test(text));
          return found && { tool: "find_slots", input: { day: found.day } };
        },
      ],
      answer: {
        en: (context) => {
          const free = freeTimes(context);
          if (free === undefined) return "Which day would you like?";
          return free.length === 0 ? "There is nothing free that day." : `We have these times free: ${free.join(", ")}.`;
        },
        es: (context) => {
          const free = freeTimes(context);
          if (free === undefined) return "¿Qué día te gustaría?";
          return free.length === 0 ? "Ese día no hay nada libre." : `Tenemos libre a estas horas: ${free.join(", ")}.`;
        },
      },
    },
  ],
};
