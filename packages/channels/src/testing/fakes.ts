/** The fake side of each provider: it signs webhooks like the real one, and receives what is sent. No network. */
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

  constructor(phoneNumberId = "100000000000001") {
    super();
    this.phoneNumberId = phoneNumberId;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    this.urls.push(input instanceof Request ? input.url : String(input));
    const fault = this.fault();
    if (fault !== undefined) return fault;
    const body = JSON.parse(init?.body as string) as {
      to: string;
      text?: { body: string };
      interactive?: { body: { text: string }; action: { buttons: { reply: { title: string } }[] } };
    };
    this.sent.push({
      to: body.to,
      text: body.text?.body ?? body.interactive?.body.text ?? "",
      buttons: body.interactive?.action.buttons.map(({ reply: button }) => button.title) ?? [],
    });
    return reply(200, { messaging_product: "whatsapp", messages: [{ id: `wamid.FAKE_OUT_${++this.calls}` }] });
  };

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

/** What the widget sends, with its token. */
export const webRequest = (token: string, body: unknown): RawRequest => ({ headers: { authorization: `Bearer ${token}` }, body: encode(body), query: {} });
