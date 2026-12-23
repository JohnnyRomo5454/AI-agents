/** A small agent that books visits, to try the server with few documents and with actions that need a yes. */
import type { AgentBlueprint, TenantId, Tool } from "@ai-agents/contracts";
import { defineTool } from "@ai-agents/agent-engine";
import { fold } from "@ai-agents/core";
import type { Tunings } from "@ai-agents/knowledge";
import { MockModel, type MockRules, type RuleContext } from "@ai-agents/models";
import { z } from "zod";
import type { DemoBusiness } from "../src/index.ts";

export const DEMO_TENANT = "bright-home" as TenantId;

export const demoBlueprint: Omit<AgentBlueprint, "tenantId" | "version"> = {
  id: "support",
  name: "Bright Home assistant",
  purpose: "Answers questions about home cleaning and books visits. Anything else is for a person.",
  instructions: "Prices are per visit. The office phone is 555-0100.",
  tone: "Friendly and short.",
  languages: ["en", "es"],
  tools: ["search_knowledge", "book_visit", "refund"],
  collections: ["public"],
  limits: { maxSteps: 6, maxToolCalls: 10, maxCostUsd: 0.05, timeoutMs: 20_000 },
  handoff: {
    maxUnanswered: 2,
    sensitiveTopics: ["legal", "lawyer", "abogado"],
    message: { en: "A person from the team will write to you here.", es: "Una persona del equipo te escribirá por aquí." },
  },
  greeting: { en: "Hi! I am the AI assistant of Bright Home.", es: "¡Hola! Soy el asistente de IA de Bright Home." },
};

export const demoDocuments = [
  { title: "Prices", text: "# Prices\n\nOven cleaning: $38\n\nFridge cleaning: $30\n\nDeep cleaning: $180, about 4 hours" },
  { title: "Precios", text: "# Precios\n\nLimpieza del horno: 38 dólares\n\nLimpieza de la nevera: 30 dólares\n\nLimpieza profunda: 180 dólares, unas 4 horas" },
  { title: "Cancellation policy", text: "# Cancellation policy\n\nYou can cancel a visit up to 24 hours before. After that, it costs $25." },
  { title: "Política de cancelación", text: "# Política de cancelación\n\nPuedes cancelar una visita hasta 24 horas antes. Después cuesta 25 dólares." },
];

export interface Booking {
  code: string;
  time: string;
}

/** The calendar is in memory: it starts empty each time. */
export function demoTools(booked: Booking[] = []): Tool[] {
  return [
    defineTool({
      name: "book_visit",
      description: "Books a visit on Tuesday, July 21.",
      input: z.object({ time: z.string().regex(/^\d{2}:\d{2}$/) }),
      effect: "external",
      approval: "customer",
      describe: ({ time }, language) => (language === "es" ? `reservar una visita el martes 21 de julio a las ${time}` : `book a visit on Tuesday, July 21 at ${time}`),
      run: async ({ time }) => {
        const booking = { code: `BH-${booked.length + 1}`, time };
        booked.push(booking);
        return booking;
      },
    }),
    defineTool({
      name: "refund",
      description: "Asks the team to refund a payment.",
      input: z.object({ usd: z.number().positive() }),
      effect: "external",
      approval: "staff",
      describe: ({ usd }, language) => (language === "es" ? `devolver ${usd} dólares` : `refund $${usd}`),
      run: async ({ usd }) => ({ refunded: true, usd }),
    }),
  ];
}

/** The line found in the documents that has the most words of the question, with its citation. */
function found({ text, results }: RuleContext): string | undefined {
  const { hits = [] } = (results[0]?.data ?? {}) as { hits?: { number?: number; text: string }[] };
  const asked = fold(text).match(/\p{L}{4,}/gu) ?? [];
  const lines = hits.flatMap(({ number, text: written }) =>
    written
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("#"))
      .map((line) => ({ line: number === undefined ? line : `${line} [${number}]`, words: asked.filter((word) => fold(line).includes(word)).length })),
  );
  const best = lines.sort((a, b) => b.words - a.words)[0];
  return best === undefined || best.words === 0 ? undefined : best.line;
}

const booking = ({ results }: RuleContext): Booking => results.at(-1)?.data as Booking;

export const demoRules: MockRules = {
  intents: [
    {
      intent: "greeting",
      when: { en: ["hi", "hello"], es: ["hola", "buenas"] },
      answer: { en: () => "Hi! How can I help you with your cleaning?", es: () => "¡Hola! ¿En qué te ayudo con tu limpieza?" },
    },
    {
      intent: "question",
      when: { en: ["how much", "cost", "price", "cancel", "cancellation"], es: ["cuanto", "cuesta", "precio", "cancelar", "cancelacion"] },
      steps: [({ text }) => ({ tool: "search_knowledge", input: { question: text } })],
      answer: {
        en: (context) => found(context) ?? "I don't have that information. Would you like to talk to a person?",
        es: (context) => found(context) ?? "No tengo esa información. ¿Quieres hablar con una persona?",
      },
    },
    {
      intent: "book",
      when: { en: ["book"], es: ["reservar", "reserva"] },
      steps: [({ text }) => ({ tool: "book_visit", input: { time: /\b9\b/.test(text) ? "09:00" : "15:00" } })],
      answer: { en: () => "At what time?", es: () => "¿A qué hora?" },
    },
    {
      intent: "refund",
      when: { en: ["refund"], es: ["reembolso", "devolver"] },
      steps: [({ text }) => ({ tool: "refund", input: { usd: Number(/\d+/.exec(text)?.[0] ?? 30) } })],
      answer: { en: () => "Done.", es: () => "Listo." },
    },
    {
      intent: "confirmed",
      when: { en: ["yes"], es: ["si"] },
      answer: {
        en: (context) => (context.results.length === 0 ? "How can I help you?" : `Your visit is booked for ${booking(context).time}. Your code is ${booking(context).code}.`),
        es: (context) => (context.results.length === 0 ? "¿En qué te ayudo?" : `Tu visita está reservada a las ${booking(context).time}. Tu código es ${booking(context).code}.`),
      },
    },
  ],
};

export const demoModel = (): MockModel => MockModel.rules(demoRules);

/** Invented. */
export const demoPrices = { "mock-1": { input: 3, cachedInput: 0.3, output: 15 }, "mock-ngrams-256": { input: 0.02, cachedInput: 0.02, output: 0 } };

/** For the mock embeddings, which compare groups of letters and not meanings. */
export const demoTunings: Tunings = { "mock-ngrams-256": { unrelated: 0.05, related: 0.4, vectorWeight: 0.4, threshold: 0.4 } };

/** Another tenant with the same content proves that neither sees the other. */
export const exampleBusiness = (booked: Booking[] = [], { tenantId, name }: Pick<DemoBusiness, "tenantId" | "name"> = { tenantId: DEMO_TENANT, name: "Bright Home" }): DemoBusiness => ({
  tenantId,
  name,
  blueprint: demoBlueprint,
  documents: () => demoDocuments.map(({ title, text }) => ({ collection: "public", title, type: "markdown", content: new TextEncoder().encode(text) })),
  tools: () => demoTools(booked),
  model: demoModel,
  prices: demoPrices,
  tunings: demoTunings,
});
