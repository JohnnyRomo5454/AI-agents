import { AppError, type AttachmentKind, type Channel, type Clock, type InboundMessage, type Media, type OutboundMessage, type RawRequest } from "@ai-agents/contracts";
import { constantTimeEqual, verifyHmac } from "@ai-agents/core";
import { z } from "zod";
import { bodyOf, bytesOf, getFrom, headerOf, postTo, refusal } from "./http.ts";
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
 * Files that a customer sent (their id lasts 7 days, and the address that it gives, 5 minutes):
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media
 *
 * Calls that a customer starts:
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/calling/user-initiated-calls
 *
 * Error codes and the window of 24 hours:
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
 *
 * Read on 2026-12-24. What only a real number can prove is in docs/channels.md.
 */

const MAX_TEXT = 4096;
const MAX_BUTTONS = 3;
const MAX_BUTTON_TITLE = 20;
const MAX_BUTTON_BODY = 1024;
/** The oldest version that Meta still serves changes with time, so it is also an option. */
const API_VERSION = "v23.0";
/** More than 24 hours after the last message of the customer. */
const OUTSIDE_WINDOW = 131047;
/** The app, the account, the number, and the number to one person: all of them pass by waiting. */
const TOO_FAST = new Set([4, 80007, 130429, 131056]);
/** People blocked or reported this number. Trying again makes it worse: somebody has to look at it in Meta. */
const RESTRICTED = 131048;

const mediaSchema = z.object({ id: z.string().regex(/^\d{1,64}$/).optional().catch(undefined), caption: z.string().optional() }).optional();
const replySchema = z.object({ id: z.string().optional(), title: z.string() }).optional();
/** WhatsApp does not say when the message of a button went out, so its id does: `option_1@1767607200000`. */
const askedAtOf = (id: string | undefined): string | undefined => {
  const at = /^option_\d+@(\d{12,14})$/.exec(id ?? "")?.[1];
  return at === undefined ? undefined : new Date(Number(at)).toISOString();
};
const messageSchema = z.object({
  from: z.string().regex(/^\d{5,20}$/),
  id: z.string().min(1).max(300),
  /** Seconds since 1970, as text. */
  timestamp: z.string().regex(/^\d{1,12}$/),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ text: z.string() }).optional(),
  interactive: z.object({ button_reply: replySchema, list_reply: replySchema }).optional(),
  audio: mediaSchema,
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

/** Somebody calls. The offer is the one of any connection of WebRTC. */
const offeredSchema = z.object({
  id: z.string().min(1).max(300),
  from: z.string().regex(/^\d{5,20}$/),
  event: z.literal("connect"),
  direction: z.literal("USER_INITIATED").optional(),
  session: z.object({ sdp_type: z.literal("offer"), sdp: z.string().min(1).max(20_000) }),
});
const callsSchema = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.object({ changes: z.array(z.object({ field: z.string(), value: z.object({ metadata: z.object({ phone_number_id: z.string() }), calls: z.array(z.unknown()).optional() }) })) })),
});

export interface OfferedCall {
  callId: string;
  /** With its country: "+15125550142". */
  from: string;
  sdp: string;
}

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
/** Where Meta keeps the files. The token goes with the request, so it goes nowhere else. */
const MEDIA_HOST = /(^|\.)(fbsbx\.com|fbcdn\.net|facebook\.com|whatsapp\.net)$/;
/** Not something that somebody wants answered. */
const SILENT = new Set(["reaction", "system"]);

export interface WhatsAppSenderOptions {
  accessToken: string;
  phoneNumberId: string;
  clock: Clock;
  apiVersion?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface WhatsAppOptions extends WhatsAppSenderOptions {
  /** Signs the webhooks. */
  appSecret: string;
  /** Chosen by us, and written in the panel of Meta when the webhook is added. */
  verifyToken: string;
}

/** Sends one message, of any kind, and says what happened to it. */
export async function sendWhatsApp(to: string, content: Record<string, unknown>, options: WhatsAppSenderOptions): Promise<{ externalId: string }> {
  const { apiVersion = API_VERSION, phoneNumberId, accessToken, fetch: request = fetch, timeoutMs = 10_000, clock } = options;
  const answer = await postTo({
    url: `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
    body: { messaging_product: "whatsapp", recipient_type: "individual", to, ...content },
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
  if (number === RESTRICTED) throw new AppError("forbidden", "WhatsApp restricted this number because people blocked or reported it. Look at its quality in WhatsApp Manager");
  if (number !== undefined && TOO_FAST.has(number)) throw new AppError("rate_limited", `WhatsApp asks to go slower (code ${number})`);
  // It said yes without an id: asking again could send it twice.
  if (answer.status < 300) throw new AppError("timeout", "WhatsApp accepted the message and gave no id", { retryable: false });
  throw refusal(answer.status, number === undefined ? "" : `, code ${number}`);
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
          const { from, id, timestamp, type, text, button, interactive, audio, image, video, document } = read.data;
          const written =
            text?.body ?? button?.text ?? interactive?.button_reply?.title ?? interactive?.list_reply?.title ?? image?.caption ?? video?.caption ?? document?.caption ?? "";
          const attachment = ATTACHMENTS[type] ?? (written === "" ? "other" : undefined);
          const mediaId = audio?.id ?? image?.id;
          const askedAt = askedAtOf(interactive?.button_reply?.id);
          const name = contacts.find((contact) => contact.wa_id === from)?.profile?.name;
          return [
            {
              externalId: id,
              customer: { channelUserId: from, phone: `+${from}`, ...(name === undefined ? {} : { name }) },
              text: written,
              ...(attachment === undefined ? {} : { attachment }),
              ...(mediaId === undefined ? {} : { mediaId }),
              sentAt: new Date(Number(timestamp) * 1000).toISOString(),
              ...(askedAt === undefined ? {} : { askedAt }),
            },
          ];
        }),
      );
  }

  /** Whether this token can use this number. Throws what Meta says. */
  async check(): Promise<void> {
    const { apiVersion = API_VERSION, phoneNumberId, accessToken, fetch: request = fetch, timeoutMs = 10_000 } = this.#options;
    const answer = await getFrom({ url: `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}?fields=id`, headers: { authorization: `Bearer ${accessToken}` }, fetch: request, timeoutMs, signal: new AbortController().signal });
    if (!answer.ok) throw refusal(answer.status, "");
  }

  /** Customers can call this number. https://developers.facebook.com/documentation/business-messaging/whatsapp/calling/call-settings */
  async allowCalls(): Promise<void> {
    await this.#post("settings", { calling: { status: "ENABLED" } });
  }

  /** The calls that start. The rest of what WhatsApp tells of them (it rings, it ended) asks for nothing. */
  parseCalls(request: RawRequest): OfferedCall[] {
    const payload = callsSchema.safeParse(bodyOf(request));
    if (!payload.success) return [];
    return payload.data.entry
      .flatMap(({ changes }) => changes)
      .filter(({ field, value }) => field === "calls" && value.metadata.phone_number_id === this.#options.phoneNumberId)
      .flatMap(({ value: { calls = [] } }) => calls)
      .flatMap((raw) => {
        const read = offeredSchema.safeParse(raw);
        return read.success ? [{ callId: read.data.id, from: `+${read.data.from}`, sdp: read.data.session.sdp }] : [];
      });
  }

  async answerCall(callId: string, action: "pre_accept" | "accept", sdp: string): Promise<void> {
    await this.#ofCall({ call_id: callId, action, session: { sdp_type: "answer", sdp } });
  }

  async endCall(callId: string, action: "reject" | "terminate"): Promise<void> {
    await this.#ofCall({ call_id: callId, action });
  }

  #ofCall(body: Record<string, unknown>): Promise<void> {
    return this.#post("calls", { messaging_product: "whatsapp", ...body });
  }

  async #post(what: "calls" | "settings", body: unknown): Promise<void> {
    const { apiVersion = API_VERSION, phoneNumberId, accessToken, fetch: request = fetch, timeoutMs = 10_000, clock } = this.#options;
    const answer = await postTo({
      url: `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/${what}`,
      body,
      headers: { authorization: `Bearer ${accessToken}` },
      fetch: request,
      timeoutMs,
      now: clock.now(),
    });
    const code = z.object({ error: z.object({ code: z.number() }) }).safeParse(answer.body);
    if (answer.status >= 300) throw refusal(answer.status, code.success ? `, code ${code.data.error.code}` : "");
  }

  async media(mediaId: string, { maxBytes, signal }: { maxBytes: number; signal: AbortSignal }): Promise<Media> {
    const { apiVersion = API_VERSION, phoneNumberId, accessToken, fetch: request = fetch, timeoutMs = 20_000 } = this.#options;
    const ask = { headers: { authorization: `Bearer ${accessToken}` }, fetch: request, timeoutMs, signal };
    const answer = await getFrom({ ...ask, url: `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(mediaId)}?phone_number_id=${encodeURIComponent(phoneNumberId)}` });
    if (!answer.ok) throw refusal(answer.status, "");
    const file = z.object({ url: z.url({ protocol: /^https$/ }), mime_type: z.string(), file_size: z.coerce.number() }).safeParse(await answer.json().catch(() => null));
    if (!file.success || !MEDIA_HOST.test(new URL(file.data.url).hostname)) throw new AppError("unavailable", "WhatsApp did not say where the file is");
    if (file.data.file_size > maxBytes) throw new AppError("invalid_input", "The file is too large");
    const content = await getFrom({ ...ask, url: file.data.url });
    if (!content.ok) throw refusal(content.status, "");
    return { bytes: await bytesOf(content, maxBytes), mediaType: file.data.mime_type.split(";")[0]?.trim().toLowerCase() ?? "" };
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
            action: { buttons: options.map((title, index) => ({ type: "reply", reply: { id: `option_${index + 1}@${this.#options.clock.now().getTime()}`, title } })) },
          },
        }
      : { type: "text", text: { preview_url: false, body } };

    return sendWhatsApp(to.channelUserId, content, this.#options);
  }
}
