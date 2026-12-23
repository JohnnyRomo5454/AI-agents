/** Bright Home, an invented company that cleans and repairs homes: everything that the support agent needs to attend its customers. */
import type { Clock, CrmPort, LeadInput, OrderPort, OrderRecord, TenantId } from "@ai-agents/contracts";
import type { ModelPrices } from "@ai-agents/core";
import { loadScenario } from "@ai-agents/knowledge/testing";
import { createSupportBlueprint } from "../blueprint.ts";

export { supportModel } from "./model.ts";
export { answerFrom, type Fragment, type Reading } from "./reading.ts";

export const BRIGHT_HOME = "bright-home" as TenantId;
export const TIME_ZONE = "America/Chicago";

export const brightHomeBlueprint = createSupportBlueprint({
  name: "Bright Home",
  about: "A company that cleans and repairs homes in Riverton and the towns around it.",
  languages: ["en", "es"],
  collections: ["public"],
  rules: ["The office phone is 555-0100.", "Prices are per visit, unless the price list says another thing."],
  greeting: {
    en: "Hi! I'm the AI assistant of Bright Home. I can answer questions about our services, check a visit, or pass you to a person. How can I help?",
    es: "¡Hola! Soy el asistente de IA de Bright Home. Puedo responder preguntas sobre nuestros servicios, consultar una visita o pasarte con una persona. ¿En qué te ayudo?",
  },
  handoffMessage: {
    en: "I'm passing you to a person from the team. They will answer you right here, and they can already read what we talked about.",
    es: "Te paso con una persona del equipo. Te responderá por aquí mismo, y ya puede leer lo que hablamos.",
  },
});

export const { documents: brightHomeDocuments, contentOf: brightHomeContent, tunings: brightHomeTunings } = loadScenario("bright-home");

/** Invented. */
export const brightHomePrices: ModelPrices = { "mock-1": { input: 3, cachedInput: 0.3, output: 15 }, "mock-ngrams-256": { input: 0.02, cachedInput: 0.02, output: 0 } };

const DAY = 24 * 60 * 60_000;

/** At 9:00 in the morning of Riverton in winter, 10:00 in summer. Never on a Sunday. */
function visitIn(days: number, clock: Clock): string {
  const day = new Date(Math.floor(clock.now().getTime() / DAY + days) * DAY + 15 * 60 * 60_000);
  return (day.getUTCDay() === 0 ? new Date(day.getTime() + DAY) : day).toISOString();
}

/** In memory, and always around today. */
export function brightHomeOrders(clock: Clock): OrderPort {
  const orders: OrderRecord[] = [
    { code: "JOB-1042", service: "Deep cleaning, 2 bedrooms", status: "scheduled", startsAt: visitIn(3, clock), owner: { phone: "512-555-0142", email: "laura@example.test" } },
    { code: "JOB-1043", service: "Water heater inspection", status: "done", startsAt: visitIn(-4, clock), owner: { phone: "512-555-0177", email: "ramona.ficticia@example.test" } },
    { code: "JOB-1044", service: "Standard cleaning, 3 bedrooms", status: "cancelled", startsAt: visitIn(1, clock), owner: { phone: "512-555-0163" } },
  ];
  return {
    name: "memory",
    find: async (tenantId, code) => (tenantId === BRIGHT_HOME ? (orders.find((order) => order.code === code) ?? null) : null),
  };
}

/** A CRM in memory. Like a real one, the same key twice is the same lead. */
export class MemoryCrm implements CrmPort {
  readonly name = "memory";
  readonly leads: (LeadInput & { tenantId: TenantId; externalId: string; key: string })[] = [];
  readonly notes: { tenantId: TenantId; leadId: string; body: string; key: string }[] = [];

  async createLead(tenantId: TenantId, lead: LeadInput, key: string): Promise<{ externalId: string }> {
    const known = this.leads.find((one) => one.tenantId === tenantId && one.key === key);
    if (known !== undefined) return { externalId: known.externalId };
    const externalId = `lead_${this.leads.length + 1}`;
    this.leads.push({ ...lead, tenantId, externalId, key });
    return { externalId };
  }

  async addNote(tenantId: TenantId, { leadId, body }: { leadId: string; body: string }, key: string): Promise<void> {
    if (!this.notes.some((one) => one.tenantId === tenantId && one.key === key)) this.notes.push({ tenantId, leadId, body, key });
  }
}

/** Counts in memory, for one process. The server counts in its database. */
export function memoryAttempts(clock: Clock): (tenantId: TenantId, key: string, windowMs: number) => Promise<number> {
  const counts = new Map<string, number>();
  return async (tenantId, key, windowMs) => {
    const place = `${tenantId} ${key} ${Math.floor(clock.now().getTime() / windowMs)}`;
    const count = (counts.get(place) ?? 0) + 1;
    counts.set(place, count);
    return count;
  };
}
