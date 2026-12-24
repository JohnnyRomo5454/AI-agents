/** Sends each approved document to a signed webhook, for n8n, Make, Zapier or a server of the business. */
import type { DocumentSink, ProcessedDocument, TenantId } from "@ai-agents/contracts";
import { sendWebhook, type WebhookOptions, type WebhookTarget } from "../webhook.ts";

export interface WebhookSinkOptions extends WebhookOptions, WebhookTarget {
  tenantId: TenantId;
  /** The document as the other side reads it: `toPlain` of the documents package. */
  plain: (document: ProcessedDocument) => unknown;
}

export function webhookSink(options: WebhookSinkOptions): DocumentSink {
  const { tenantId, plain } = options;
  return {
    name: "webhook",
    export: async (document, idempotencyKey) => {
      const event = { event: "document.approved", id: idempotencyKey, business: tenantId, document: plain(document) };
      await sendWebhook(options, event, idempotencyKey, options);
      return { externalId: idempotencyKey };
    },
  };
}
