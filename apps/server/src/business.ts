/** The first day of a real business: its owner, an assistant that answers from its documents, and the key of its chat. */
import { AppError, type TenantId } from "@ai-agents/contracts";
import { createSupportBlueprint } from "@ai-agents/support";
import { z } from "zod";
import type { Assembly } from "./create.ts";
import { widgetKey } from "./http/widget.ts";
import { newPassword } from "./passwords.ts";
import { hashPassword } from "./secrets.ts";

export const businessSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/, "lower case letters, digits and dashes"),
  name: z.string().trim().min(1).max(100),
  /** One sentence about what it does. It is also its first document. */
  about: z.string().trim().min(10).max(500),
  ownerEmail: z.email().max(200),
  /** What the team reads when they attend a conversation. */
  ownerName: z.string().trim().min(1).max(100).default("Owner"),
  /** The only site where its chat can be used. */
  site: z.url().transform((value) => new URL(value).origin),
  dailyBudgetUsd: z.coerce.number().positive().max(10_000).default(5),
});

export interface CreatedBusiness {
  widgetKey: string;
  /** Only when the owner was made now. It is not saved anywhere: it cannot be shown again. */
  password?: string;
}

/** Running it again changes nothing that the business may have changed since. */
export async function createBusiness({ runtime, knowledge }: Assembly, input: z.input<typeof businessSchema>): Promise<CreatedBusiness> {
  const parsed = businessSchema.safeParse(input);
  if (!parsed.success) throw new AppError("invalid_input", `The business is not valid. ${z.prettifyError(parsed.error)}`);
  const { id, name, about, ownerEmail, ownerName, site, dailyBudgetUsd } = parsed.data;
  const tenantId = id as TenantId;
  const { storage, token } = runtime;

  if ((await storage.getTenant(tenantId)) === null) await storage.saveTenant(tenantId, { name, dailyBudgetUsd, retentionDays: 90 });
  // An id typed wrong can be the one of another business, and this would hand it to somebody else.
  const isSomebodyElses = await storage.forServer(tenantId, async (_, { users }) => (await users.byEmail(ownerEmail)) === null && (await users.list()).length > 0);
  if (isSomebodyElses) throw new AppError("conflict", `The business ${id} already exists, with other people. Choose another BUSINESS_ID, or add people from its panel`);
  // Before the assistant: it cannot be saved with a collection that does not exist.
  await knowledge.ingest(tenantId, { title: `About ${name}`, collection: "public", type: "markdown", content: new TextEncoder().encode(`# About ${name}\n\n${about}\n`) });
  const password = newPassword(token);
  const passwordHash = await hashPassword(password);
  const isNew = await storage.forServer(tenantId, async ({ agents }, server) => {
    const blueprint = createSupportBlueprint({
      name,
      about,
      languages: ["en", "es"],
      collections: ["public"],
      // No CRM and no orders are connected on the first day: what they would do is for a person.
      tools: ["search_knowledge"],
      greeting: {
        en: `Hi! I'm the AI assistant of ${name}. I can answer questions about it, or pass you to a person. How can I help?`,
        es: `¡Hola! Soy el asistente de IA de ${name}. Puedo responder preguntas sobre la empresa o pasarte con una persona. ¿En qué te ayudo?`,
      },
      handoffMessage: {
        en: "I'm passing you to a person from the team. They will answer you right here.",
        es: "Te paso con una persona del equipo. Te responderá aquí mismo.",
      },
    });
    if ((await agents.get(blueprint.id)) === null) await agents.save(blueprint);
    if ((await server.widgetKeys.list()).every((widget) => widget.id !== "site")) await server.widgetKeys.save({ id: "site", agentId: blueprint.id, allowedOrigins: [site] });
    if ((await server.users.byEmail(ownerEmail)) !== null) return false;
    await server.users.save({ id: runtime.ids("user"), email: ownerEmail, name: ownerName, passwordHash, role: "owner" });
    return true;
  });
  return { widgetKey: widgetKey(tenantId, "site"), ...(isNew ? { password } : {}) };
}
