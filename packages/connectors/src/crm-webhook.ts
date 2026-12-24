/*
 * A CRM reached by a signed webhook. The fields are the ones of a website form, which is what the `lead-capture`
 * module of AI-automation reads, so its deduplication, scoring and assignment apply to these leads too:
 * https://github.com/JohnnyRomo5454/AI-automation/tree/main/modulos/lead-capture
 */
import { AppError, type Clock, type CrmPort, type LeadInput, type TenantId } from "@ai-agents/contracts";
import { z } from "zod";
import type { CallOptions } from "./http/request.ts";
import { sendWebhook, type WebhookTarget } from "./webhook.ts";

export interface CrmWebhook extends WebhookTarget {
  /** Where notes go. The `lead-capture` form has no notes, so without it they are refused. */
  notesUrl?: string;
}

export interface WebhookCrmOptions extends CallOptions {
  target: (tenantId: TenantId) => CrmWebhook | Promise<CrmWebhook>;
  clock: Clock;
}

const answerSchema = z.looseObject({ status: z.string().optional(), leadId: z.string().optional(), contactId: z.string().optional() });

/** The names that the form uses. `submission_id` is what makes a repeated delivery one lead. */
export function leadForm(tenantId: TenantId, lead: LeadInput, key: string): Record<string, string> {
  const fields = {
    "first name": lead.firstName,
    "last name": lead.lastName,
    email: lead.email,
    phone: lead.phone,
    service: lead.service,
    message: lead.message,
    channel: lead.source,
    "conversation id": lead.conversationId,
    business: tenantId,
    submission_id: key,
  };
  return Object.fromEntries(Object.entries(fields).filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== ""));
}

export class WebhookCrm implements CrmPort {
  readonly name = "webhook";
  readonly #options: WebhookCrmOptions;

  constructor(options: WebhookCrmOptions) {
    this.#options = options;
  }

  /** `externalId` is the lead or contact that the receiver names, or the key when it names none. */
  async createLead(tenantId: TenantId, lead: LeadInput, idempotencyKey: string): Promise<{ externalId: string }> {
    const target = await this.#options.target(tenantId);
    const answer = answerSchema.safeParse(await sendWebhook(target, leadForm(tenantId, lead, idempotencyKey), idempotencyKey, this.#options));
    const { status, leadId, contactId } = answer.data ?? {};
    if (status === "rejected") throw new AppError("invalid_input", "The CRM did not take the lead");
    return { externalId: leadId ?? contactId ?? idempotencyKey };
  }

  async addNote(tenantId: TenantId, { leadId, body }: { leadId: string; body: string }, idempotencyKey: string): Promise<void> {
    const { notesUrl, secret } = await this.#options.target(tenantId);
    if (notesUrl === undefined) throw new AppError("not_supported", "This CRM has no address for notes");
    await sendWebhook({ url: notesUrl, secret }, { kind: "note", lead_id: leadId, body, business: tenantId, submission_id: idempotencyKey }, idempotencyKey, this.#options);
  }
}
