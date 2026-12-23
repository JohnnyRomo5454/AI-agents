/** The two invented businesses of the demo of the panel: a company of home services and a dental clinic. */
import { defineTool } from "@ai-agents/agent-engine";
import type { ModelMessage, ModelProvider, ModelRequest, TenantId } from "@ai-agents/contracts";
import { fold } from "@ai-agents/core";
import { MockModel, type MockRules } from "@ai-agents/models";
import { brightHome, type DemoBusiness } from "@ai-agents/server";
import { createSupportBlueprint } from "@ai-agents/support";
import { z } from "zod";

const EMAIL = /[^\s@,;:<>()]+@[^\s@,;:<>()]+\.[a-z]{2,}/i;
const WRITTEN_QUOTE = /\b(?:written quote|formal quote|cotizacion por escrito|presupuesto por escrito)\b/;

/** It needs a person of the team: money is promised in the name of the business. */
const sendQuote = defineTool({
  name: "send_quote",
  description: "Emails a written quote to a customer. A person of the team checks it before it is sent.",
  input: z.object({ email: z.email().max(200), service: z.string().min(1).max(120), amountUsd: z.number().positive().max(10_000) }),
  effect: "external",
  approval: "staff",
  describe: ({ email, service, amountUsd }, language) =>
    language === "es" ? `enviar una cotización de ${amountUsd} dólares por ${service} a ${email}` : `send a quote of $${amountUsd} for ${service} to ${email}`,
  run: async () => ({ sent: true }),
});

const textOf = (message: ModelMessage | undefined): string =>
  message?.role === "user" ? message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n") : "";
const lastSaid = ({ messages }: ModelRequest): string => textOf(messages.findLast((message) => message.role === "user"));
const isQuote = (request: ModelRequest): boolean =>
  (request.tools?.some(({ name }) => name === "send_quote") ?? false) && WRITTEN_QUOTE.test(fold(lastSaid(request))) && EMAIL.test(lastSaid(request));

const SERVICES = [
  { asked: /move|mudanza/, en: "Move-out cleaning", es: "limpieza de mudanza", amountUsd: 320 },
  { asked: /office|oficina/, en: "Weekly office cleaning", es: "limpieza semanal de oficina", amountUsd: 540 },
  { asked: /whiten|blanquea/, en: "Whitening for two", es: "blanqueamiento para dos", amountUsd: 480 },
  { asked: /./, en: "Deep cleaning, 2 bedrooms", es: "limpieza profunda de 2 dormitorios", amountUsd: 210 },
];

const answer = (sent: string, other: string) => ({ results }: { results: readonly { tool: string; data: unknown }[] }): string =>
  results.some(({ tool, data }) => tool === "send_quote" && (data as { sent?: boolean } | null)?.sent === true) ? sent : other;

const quoteRules: MockRules = {
  intents: [
    {
      intent: "written_quote",
      when: { en: ["written quote", "formal quote"], es: ["cotizacion por escrito", "presupuesto por escrito"] },
      steps: [
        ({ text, language }) => {
          const service = SERVICES.find(({ asked }) => asked.test(fold(text))) ?? SERVICES.at(-1);
          const email = EMAIL.exec(text)?.[0].replace(/\.$/, "");
          return service === undefined || email === undefined ? undefined : { tool: "send_quote", input: { email, service: service[language], amountUsd: service.amountUsd } };
        },
      ],
      answer: {
        en: answer("Done: the written quote is on its way to your email.", "The team will look at your request and write to you."),
        es: answer("Listo: la cotización por escrito va en camino a tu correo.", "El equipo revisará tu solicitud y te escribirá."),
      },
    },
  ],
};

/** The model of the support agent, which also knows how to ask for a written quote. */
function demoModel(): ModelProvider {
  const support = brightHome.model();
  const quotes = MockModel.rules(quoteRules);
  return { name: support.name, stream: (request, signal) => (isQuote(request) ? quotes : support).stream(request, signal) };
}

/** With the written quotes, which need a person. */
const quoting = (blueprint: DemoBusiness["blueprint"]): DemoBusiness["blueprint"] => ({ ...blueprint, tools: [...blueprint.tools, "send_quote"] });

export const brightHomeDemo: DemoBusiness = {
  ...brightHome,
  blueprint: quoting(brightHome.blueprint),
  tools: (help) => [...brightHome.tools(help), sendQuote],
  model: demoModel,
};

const markdown = (title: string, lines: string[]) => ({
  title,
  collection: "public",
  type: "markdown" as const,
  content: new TextEncoder().encode(`# ${title}\n\n${lines.join("\n\n")}`),
});

const DENTAL = "harbor-dental" as TenantId;

export const harborDental: DemoBusiness = {
  ...brightHomeDemo,
  tenantId: DENTAL,
  name: "Harbor Dental",
  blueprint: quoting(createSupportBlueprint({
    name: "Harbor Dental",
    about: "A dental clinic in Port Ellis.",
    languages: ["en", "es"],
    collections: ["public"],
    rules: ["Never give medical advice: offer a person for anything about pain, medicines or a treatment."],
    sensitiveTopics: ["bleeding", "swelling", "sangrado", "hinchazón"],
    greeting: {
      en: "Hi! I'm the AI assistant of Harbor Dental. I can answer about prices, hours and appointments.",
      es: "¡Hola! Soy el asistente de IA de Harbor Dental. Puedo responder sobre precios, horarios y citas.",
    },
    handoffMessage: { en: "I'm passing you to a person of the front desk.", es: "Te paso con una persona de recepción." },
  })),
  documents: () => [
    markdown("Prices 2026", ["Dental cleaning: $95, about 45 minutes", "First visit with X-rays: $120", "Whitening: $260", "Filling: from $140"]),
    markdown("Precios 2026", ["Limpieza dental: 95 dólares, unos 45 minutos", "Primera visita con radiografías: 120 dólares", "Blanqueamiento: 260 dólares", "Empaste: desde 140 dólares"]),
    markdown("Opening hours", ["Monday to Friday: 8:00 to 18:00", "Saturdays: 9:00 to 13:00", "Sundays: closed"]),
    markdown("Horario", ["Lunes a viernes: de 8:00 a 18:00", "Sábados: de 9:00 a 13:00", "Domingos: cerrado"]),
    markdown("Appointments and insurance", [
      "You can cancel an appointment up to 24 hours before at no cost. After that, the fee is $40.",
      "We accept Harbor Mutual and Bluewave insurance.",
      "Payment by card or cash. Payment plans for treatments over $500.",
    ]),
    markdown("Citas y seguros", [
      "Puedes cancelar una cita hasta 24 horas antes sin costo. Después, el cargo es de 40 dólares.",
      "Aceptamos los seguros Harbor Mutual y Bluewave.",
      "Pago con tarjeta o en efectivo. Planes de pago para tratamientos de más de 500 dólares.",
    ]),
  ],
};
