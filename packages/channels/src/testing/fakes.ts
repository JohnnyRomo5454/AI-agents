/** The fake side of each provider: it signs webhooks like the real one, and receives what is sent. No network. */
import { createHmac } from "node:crypto";
import type { RawRequest } from "@ai-agents/contracts";
import { signHmac } from "@ai-agents/core";

export interface SentMessage {
  to: string;
  text: string;
  /** Labels of the buttons, when it had them. */
  buttons: string[];
}

const encode = (value: unknown): Uint8Array => Buffer.from(JSON.stringify(value));
const reply = (status: number, body: unknown, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers });

/** How a fake provider behaves the next time it is called. */
type Fault = { status: number; body: unknown } | { throws: "timeout" | "refused" };

class FakeProvider {
  readonly sent: SentMessage[] = [];
  readonly #faults: Fault[] = [];
  protected calls = 0;

  failNext(...faults: Fault[]): void {
    this.#faults.push(...faults);
  }

  protected fault(): Response | undefined {
    const fault = this.#faults.shift();
    if (fault === undefined) return undefined;
    if ("status" in fault) return reply(fault.status, fault.body);
    if (fault.throws === "refused") throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    throw new DOMException("The operation timed out", "TimeoutError");
  }
}

export class FakeWhatsApp extends FakeProvider {
  readonly appSecret = "fake-whatsapp-app-secret";
  readonly verifyToken = "fake-whatsapp-verify-token";
  readonly accessToken = "fake-whatsapp-access-token";
  readonly phoneNumberId: string;
  /** Where the fake expects to be called. */
  readonly urls: string[] = [];
  /** What was changed in the number. */
  readonly settings: unknown[] = [];
  /** What was done with each call, in order. */
  readonly ofCalls: { call_id: string; action: string; sdp?: string }[] = [];
  /** What customers sent, by its id. */
  readonly files = new Map<string, { bytes: Uint8Array; mediaType: string; size?: number; url?: string }>();

  constructor(phoneNumberId = "100000000000001") {
    super();
    this.phoneNumberId = phoneNumberId;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    this.urls.push(url.href);
    const fault = this.fault();
    if (fault !== undefined) return fault;
    if (new Headers(init?.headers).get("authorization") !== `Bearer ${this.accessToken}`) return reply(401, { error: { code: 190 } });
    if (init?.method === "GET" && url.pathname.endsWith(`/${this.phoneNumberId}`)) return reply(200, { id: this.phoneNumberId });
    if (url.pathname.endsWith("/settings")) {
      this.settings.push(JSON.parse(init?.body as string));
      return reply(200, { success: true });
    }
    if (init?.method === "GET") return this.#file(url);
    if (url.pathname.endsWith("/calls")) {
      const { call_id, action, session } = JSON.parse(init?.body as string) as { call_id: string; action: string; session?: { sdp: string } };
      this.ofCalls.push({ call_id, action, ...(session === undefined ? {} : { sdp: session.sdp }) });
      return reply(200, { messaging_product: "whatsapp", success: true });
    }
    const body = JSON.parse(init?.body as string) as {
      to: string;
      text?: { body: string };
      template?: { name: string; language: { code: string }; components?: { type: string; parameters: { type: string; text: string }[] }[] };
      interactive?: { body: { text: string }; action: { buttons: { reply: { title: string } }[] } };
    };
    // A template arrives with its name and its values: the words around them are in Meta.
    const values = body.template?.components?.flatMap(({ parameters }) => parameters.map(({ text }) => text)) ?? [];
    if (values.some((value) => value === "" || /[\n\t]| {5}/.test(value))) return reply(400, { error: { code: 100 } });
    this.sent.push({
      to: body.to,
      text: body.text?.body ?? body.interactive?.body.text ?? (body.template === undefined ? "" : [`${body.template.name} (${body.template.language.code})`, ...values].join(" | ")),
      buttons: body.interactive?.action.buttons.map(({ reply: button }) => button.title) ?? [],
    });
    return reply(200, { messaging_product: "whatsapp", messages: [{ id: `wamid.FAKE_OUT_${++this.calls}` }] });
  };

  /** First where the file is, and then the file. */
  #file(url: URL): Response {
    const id = url.pathname.split("/").at(-1) ?? "";
    const file = this.files.get(id);
    if (file === undefined) return reply(404, { error: { code: 100 } });
    if (url.hostname !== "graph.facebook.com") return new Response(Buffer.from(file.bytes), { headers: { "content-type": file.mediaType } });
    return reply(200, { messaging_product: "whatsapp", url: file.url ?? `https://lookaside.fbsbx.com/whatsapp_business/attachments/${id}`, mime_type: file.mediaType, sha256: "", file_size: file.size ?? file.bytes.byteLength, id });
  }

  signed(payload: unknown): RawRequest {
    const body = encode(payload);
    return { headers: { "x-hub-signature-256": `sha256=${signHmac(body, this.appSecret)}` }, body, query: {} };
  }

  payload(value: Record<string, unknown>): unknown {
    return {
      object: "whatsapp_business_account",
      entry: [{ id: "200000000000002", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "15125550100", phone_number_id: this.phoneNumberId }, ...value } }] }],
    };
  }

  /** `type` and its fields, as WhatsApp sends each kind of message. */
  webhook(messages: readonly { id: string; from: string; at: Date; name?: string; text?: string; extra?: Record<string, unknown> }[]): RawRequest {
    return this.signed(
      this.payload({
        contacts: messages.map(({ from, name = "Laura" }) => ({ wa_id: from, profile: { name } })),
        messages: messages.map(({ id, from, at, text, extra }) => ({
          from,
          id,
          timestamp: String(Math.floor(at.getTime() / 1000)),
          ...(extra ?? { type: "text", text: { body: text ?? "" } }),
        })),
      }),
    );
  }

  /** Somebody calls this number. */
  calling(id: string, from: string, sdp: string, more: Record<string, unknown> = {}): RawRequest {
    return this.#ofCalls({ id, from, to: "15125550100", event: "connect", timestamp: "1767607200", direction: "USER_INITIATED", session: { sdp_type: "offer", sdp }, ...more });
  }
  hungUp(id: string, from: string): RawRequest {
    return this.#ofCalls({ id, from, to: "15125550100", event: "terminate", timestamp: "1767607260", direction: "USER_INITIATED", status: "COMPLETED", duration: 60 });
  }
  #ofCalls(call: Record<string, unknown>): RawRequest {
    const payload = this.payload({ calls: [call] }) as { entry: { changes: { field: string }[] }[] };
    for (const { changes } of payload.entry) for (const change of changes) change.field = "calls";
    return this.signed(payload);
  }

  receipt(id = "wamid.FAKE_OUT_1"): RawRequest {
    return this.signed(this.payload({ statuses: [{ id, status: "delivered", timestamp: "1767607200", recipient_id: "15125550142" }] }));
  }
}

export class FakeTelegram extends FakeProvider {
  readonly botToken = "123456:fake-telegram-bot-token";
  readonly secretToken = "fake-telegram-secret-token";

  readonly fetch: typeof fetch = async (_, init) => {
    const fault = this.fault();
    if (fault !== undefined) return fault;
    const body = JSON.parse(init?.body as string) as { chat_id: number; text: string; reply_markup?: { inline_keyboard: { text: string }[][] } };
    this.sent.push({ to: String(body.chat_id), text: body.text, buttons: body.reply_markup?.inline_keyboard.flat().map(({ text }) => text) ?? [] });
    return reply(200, { ok: true, result: { message_id: ++this.calls } });
  };

  signed(update: unknown): RawRequest {
    return { headers: { "x-telegram-bot-api-secret-token": this.secretToken }, body: encode(update), query: {} };
  }

  update(updateId: number, chatId: number, at: Date, fields: Record<string, unknown>, name = "Laura"): RawRequest {
    const chat = { id: chatId, type: "private" };
    return this.signed({ update_id: updateId, message: { message_id: updateId, date: Math.floor(at.getTime() / 1000), chat, from: { id: chatId, first_name: name }, ...fields } });
  }

  press(updateId: number, chatId: number, data: string, askedAt?: Date): RawRequest {
    return this.signed({ update_id: updateId, callback_query: { id: `cb_${updateId}`, from: { id: chatId, first_name: "Laura" }, data, message: { chat: { id: chatId, type: "private" }, ...(askedAt === undefined ? {} : { date: Math.floor(askedAt.getTime() / 1000) }) } } });
  }
}

export class FakeResend extends FakeProvider {
  readonly apiKey = "re_fake_key";
  readonly emails: { from: string; to: string; subject: string; text: string }[] = [];
  readonly #keys = new Map<string, string>();

  readonly fetch: typeof fetch = async (_, init) => {
    const fault = this.fault();
    if (fault !== undefined) return fault;
    const headers = new Headers(init?.headers);
    if (headers.get("authorization") !== `Bearer ${this.apiKey}`) return reply(401, { name: "validation_error" });
    const key = headers.get("idempotency-key") ?? "";
    const known = this.#keys.get(key);
    if (known !== undefined) return reply(200, { id: known });
    const { from, to, subject, text } = JSON.parse(init?.body as string) as { from: string; to: string[]; subject: string; text: string };
    const id = `email-${++this.calls}`;
    if (key !== "") this.#keys.set(key, id);
    this.emails.push({ from, to: to.join(", "), subject, text });
    this.sent.push({ to: to.join(", "), text, buttons: [] });
    return reply(200, { id });
  };
}

export class FakeTwilio extends FakeProvider {
  readonly accountSid = "AC00000000000000000000000000000001";
  readonly authToken = "fake-twilio-auth-token";
  readonly from = "+15125550100";
  /** Who answered STOP to this number. */
  readonly stopped = new Set<string>();

  readonly fetch: typeof fetch = async (_, init) => {
    const fault = this.fault();
    if (fault !== undefined) return fault;
    const basic = Buffer.from(`${this.accountSid}:${this.authToken}`).toString("base64");
    if (new Headers(init?.headers).get("authorization") !== `Basic ${basic}`) return reply(401, { code: 20003 });
    const fields = new URLSearchParams(init?.body as string);
    const to = fields.get("To") ?? "";
    if (this.stopped.has(to)) return reply(400, { code: 21610 });
    this.sent.push({ to, text: fields.get("Body") ?? "", buttons: [] });
    return reply(201, { sid: `SM${String(++this.calls).padStart(32, "0")}`, status: "queued" });
  };

  /** A message that somebody writes to the number, delivered to `url`. */
  webhook(url: string, fields: Record<string, string>): RawRequest {
    const all: Record<string, string> = { MessageSid: "SM_IN_1", AccountSid: this.accountSid, To: this.from, NumMedia: "0", ...fields };
    const signed = Object.keys(all).sort().reduce((text, name) => text + name + (all[name] ?? ""), url);
    const signature = createHmac("sha1", this.authToken).update(signed).digest("base64");
    return { headers: { "x-twilio-signature": signature, "content-type": "application/x-www-form-urlencoded" }, body: Buffer.from(new URLSearchParams(all).toString()), query: {} };
  }
}

/** What the widget sends, with its token. */
export const webRequest = (token: string, body: unknown): RawRequest => ({ headers: { authorization: `Bearer ${token}` }, body: encode(body), query: {} });
