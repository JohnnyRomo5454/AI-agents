import { AppError, type AttachmentKind, type Channel, type Clock, type InboundMessage, type OutboundMessage, type RawRequest } from "@ai-agents/contracts";
import { constantTimeEqual, verifyHmac } from "@ai-agents/core";
import { z } from "zod";
import { bodyOf, headerOf, postJson, refusal } from "./http.ts";
import { withList } from "./text.ts";

/**
 * WhatsApp Cloud API of Meta.
 *
 * Signature and verification of the webhook:
 * https://developers.facebook.com/docs/graph-api/webhooks/getting-started
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint
 * Reply buttons (3 buttons, titles of 20 characters, body of 1024):
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages
 *
 * [VERIFICAR] Those pages could not be opened from the build environment: what is above was read in search
 * results. The shape of the payloads, the address to send, the API version, the text of 4096 characters, the
 * window of 24 hours and the error codes below come from knowledge of the API, not from a page read now.
 */

const MAX_TEXT = 4096;
const MAX_BUTTONS = 3;
const MAX_BUTTON_TITLE = 20;
const MAX_BUTTON_BODY = 1024;
/** [VERIFICAR] The oldest version that Meta still serves changes with time: it is an option. */
const API_VERSION = "v23.0";
/** [VERIFICAR] Free text after the window of 24 hours, and the limits of speed. */
const OUTSIDE_WINDOW = 131047;
const TOO_FAST = new Set([4, 80007, 130429, 131048, 131056]);

const mediaSchema = z.object({ caption: z.string().optional() }).partial().optional();
const replySchema = z.object({ title: z.string() }).optional();
const messageSchema = z.object({
  from: z.string().regex(/^\d{5,20}$/),
  id: z.string().min(1).max(300),
  /** Seconds since 1970, as text. */
  timestamp: z.string().regex(/^\d{1,12}$/),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ text: z.string() }).optional(),
  interactive: z.object({ button_reply: replySchema, list_reply: replySchema }).optional(),
  image: mediaSchema,
  video: mediaSchema,
  document: mediaSchema,
});

const payloadSchema = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          value: z.object({
            metadata: z.object({ phone_number_id: z.string() }),
            contacts: z.array(z.object({ wa_id: z.string(), profile: z.object({ name: z.string() }).optional() })).optional(),
            // Read one by one: a message of a new kind does not take the others with it.
            messages: z.array(z.unknown()).optional(),
          }),
        }),
      ),
    }),
  ),
});

const ATTACHMENTS: Readonly<Record<string, AttachmentKind>> = {
  audio: "audio",
  image: "image",
  sticker: "image",
  video: "video",
  location: "location",
  document: "document",
  contacts: "other",
  unsupported: "other",
};
/** Not something that somebody wants answered. */
const SILENT = new Set(["reaction", "system"]);

export interface WhatsAppOptions {
  /** Signs the webhooks. */
  appSecret: string;
  /** Chosen by us, and written in the panel of Meta when the webhook is added. */
  verifyToken: string;
  accessToken: string;
  phoneNumberId: string;
  clock: Clock;
  apiVersion?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class WhatsAppChannel implements Channel {
  readonly name = "whatsapp";
  readonly capabilities = { streaming: false, buttons: true, maxTextLength: MAX_TEXT, replyWindowHours: 24 };
  readonly #options: WhatsAppOptions;

  constructor(options: WhatsAppOptions) {
    this.#options = options;
  }

  async verify(request: RawRequest): Promise<void> {
    const signature = /^sha256=([0-9a-fA-F]{64})$/.exec(headerOf(request, "x-hub-signature-256") ?? "")?.[1];
    if (!verifyHmac({ payload: request.body, signature, secret: this.#options.appSecret })) {
      throw new AppError("unauthorized", "The signature of WhatsApp is not valid");
    }
  }

  /** The check that Meta does when the webhook is added. Returns what must be answered. */
  verifySubscription(query: Readonly<Record<string, string>>): string {
    const { "hub.mode": mode, "hub.verify_token": token = "", "hub.challenge": challenge } = query;
    if (mode !== "subscribe" || challenge === undefined || !constantTimeEqual(token, this.#options.verifyToken)) {
      throw new AppError("unauthorized", "The verify token of WhatsApp is not valid");
    }
    return challenge;
  }

  parse(request: RawRequest): InboundMessage[] {
    const payload = payloadSchema.safeParse(bodyOf(request));
    if (!payload.success) return [];
    return payload.data.entry
      .flatMap(({ changes }) => changes.map(({ value }) => value))
      .filter(({ metadata }) => metadata.phone_number_id === this.#options.phoneNumberId)
      .flatMap(({ messages = [], contacts = [] }) =>
        messages.flatMap((raw) => {
          const read = messageSchema.safeParse(raw);
          if (!read.success || SILENT.has(read.data.type)) return [];
          const { from, id, timestamp, type, text, button, interactive, image, video, document } = read.data;
          const written =
            text?.body ?? button?.text ?? interactive?.button_reply?.title ?? interactive?.list_reply?.title ?? image?.caption ?? video?.caption ?? document?.caption ?? "";
          const attachment = ATTACHMENTS[type] ?? (written === "" ? "other" : undefined);
          const name = contacts.find((contact) => contact.wa_id === from)?.profile?.name;
          return [
            {
              externalId: id,
              customer: { channelUserId: from, phone: `+${from}`, ...(name === undefined ? {} : { name }) },
              text: written,
              ...(attachment === undefined ? {} : { attachment }),
              sentAt: new Date(Number(timestamp) * 1000).toISOString(),
            },
          ];
        }),
      );
  }

  async send({ to, text, options = [] }: OutboundMessage): Promise<{ externalId: string }> {
    const asButtons =
      options.length > 0 && options.length <= MAX_BUTTONS && options.every((option) => option.length <= MAX_BUTTON_TITLE) && text.length <= MAX_BUTTON_BODY;
    const body = asButtons ? text : withList(text, options);
    if (body.length > MAX_TEXT) throw new AppError("invalid_input", "The message is too long for WhatsApp");
    const content = asButtons
      ? {
          type: "interactive",
          interactive: {
            type: "button",
            body: { text: body },
            action: { buttons: options.map((title, index) => ({ type: "reply", reply: { id: `option_${index + 1}`, title } })) },
          },
        }
      : { type: "text", text: { preview_url: false, body } };

    const { apiVersion = API_VERSION, phoneNumberId, accessToken, fetch: request = fetch, timeoutMs = 10_000, clock } = this.#options;
    const answer = await postJson({
      url: `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
      body: { messaging_product: "whatsapp", recipient_type: "individual", to: to.channelUserId, ...content },
      headers: { authorization: `Bearer ${accessToken}` },
      fetch: request,
      timeoutMs,
      now: clock.now(),
    });
    const id = z.object({ messages: z.tuple([z.object({ id: z.string() })]) }).safeParse(answer.body);
    if (answer.status < 300 && id.success) return { externalId: id.data.messages[0].id };

    const code = z.object({ error: z.object({ code: z.number() }) }).safeParse(answer.body);
    const number = code.success ? code.data.error.code : undefined;
    if (number === OUTSIDE_WINDOW) throw new AppError("forbidden", "WhatsApp does not allow free text 24 hours after the last message of the customer");
    if (number !== undefined && TOO_FAST.has(number)) throw new AppError("rate_limited", `WhatsApp asks to go slower (code ${number})`);
    // It said yes without an id: asking again could send it twice.
    if (answer.status < 300) throw new AppError("timeout", "WhatsApp accepted the message and gave no id", { retryable: false });
    throw refusal(answer.status, number === undefined ? "" : `, code ${number}`);
  }
}
