import type { Messenger, TextMessage } from "@ai-agents/contracts";
import { sendWhatsApp, type WhatsAppSenderOptions } from "../whatsapp.ts";
import { fit } from "./fit.ts";

/**
 * A business that starts to talk can only send a template that Meta approved before. Its words are fixed, and what
 * changes goes in {{1}}, {{2}}…: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
 * (read on 2026-12-26). A value cannot be empty, nor have line breaks, tabs or more than four spaces together.
 */
export interface WhatsAppMessengerOptions extends WhatsAppSenderOptions {
  template: { name: string; /** The code that it was approved with: "es", "en_US". */ language: string };
}

const MAX_VALUE = 300;
const NOTHING = "-";

export class WhatsAppMessenger implements Messenger {
  readonly name = "whatsapp";
  readonly #options: WhatsAppMessengerOptions;

  constructor(options: WhatsAppMessengerOptions) {
    this.#options = options;
  }

  send({ to, text, values = [text] }: TextMessage): Promise<{ externalId: string }> {
    const { template } = this.#options;
    const parameters = values.map((value) => ({ type: "text", text: fit(value.replace(/\s+/g, " ").trim() || NOTHING, MAX_VALUE) }));
    return sendWhatsApp(
      to.replace(/\D/g, ""),
      { type: "template", template: { name: template.name, language: { code: template.language }, ...(parameters.length === 0 ? {} : { components: [{ type: "body", parameters }] }) } },
      this.#options,
    );
  }
}
