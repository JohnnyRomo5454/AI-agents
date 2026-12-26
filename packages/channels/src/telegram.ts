import { AppError, type AttachmentKind, type Channel, type Clock, type InboundMessage, type OutboundMessage, type RawRequest } from "@ai-agents/contracts";
import { constantTimeEqual, sleep } from "@ai-agents/core";
import { z } from "zod";
import { bodyOf, headerOf, postTo, refusal } from "./http.ts";
import { withList } from "./text.ts";

/**
 * Telegram Bot API: https://core.telegram.org/bots/api · limits: https://core.telegram.org/bots/faq
 * Read there on 2026-12-24: the header with the secret token, texts of 4096 characters, buttons of 64 bytes, about
 * one message per second to a chat and 30 per second in total.
 */

const MAX_TEXT = 4096;
const MAX_BUTTON_BYTES = 64;
const BETWEEN_TO_ONE_CHAT_MS = 1000;
const PER_SECOND = 30;
/** A longer wait is left to the job queue. */
const MAX_WAIT_MS = 5000;

const chatSchema = z.object({ id: z.int(), type: z.string() });
const userSchema = z.object({ first_name: z.string(), last_name: z.string().optional() });
const messageSchema = z.object({
  date: z.int(),
  chat: chatSchema,
  from: userSchema.optional(),
  text: z.string().optional(),
  caption: z.string().optional(),
  voice: z.unknown().optional(),
  audio: z.unknown().optional(),
  video_note: z.unknown().optional(),
  photo: z.unknown().optional(),
  sticker: z.unknown().optional(),
  video: z.unknown().optional(),
  animation: z.unknown().optional(),
  location: z.unknown().optional(),
  venue: z.unknown().optional(),
  document: z.unknown().optional(),
  contact: z.unknown().optional(),
  poll: z.unknown().optional(),
});
const updateSchema = z.object({
  update_id: z.int(),
  message: messageSchema.optional(),
  callback_query: z.object({ id: z.string(), from: userSchema, data: z.string().optional(), message: z.object({ chat: chatSchema, date: z.int().optional() }).optional() }).optional(),
});

const ATTACHMENTS = [
  ["voice", "audio"],
  ["audio", "audio"],
  ["video_note", "video"],
  // An animation also arrives as a document.
  ["animation", "video"],
  ["video", "video"],
  ["photo", "image"],
  ["sticker", "image"],
  ["location", "location"],
  ["venue", "location"],
  ["document", "document"],
  ["contact", "other"],
  ["poll", "other"],
] as const satisfies readonly (readonly [string, AttachmentKind])[];

const nameOf = ({ first_name, last_name }: z.infer<typeof userSchema>): string => [first_name, last_name].filter(Boolean).join(" ");

export interface TelegramSenderOptions {
  botToken: string;
  clock: Clock;
  fetch?: typeof fetch;
  timeoutMs?: number;
  wait?: (ms: number) => Promise<void>;
}

export interface TelegramOptions extends TelegramSenderOptions {
  /** Chosen by us and given to `setWebhook`: Telegram sends it back with each update. */
  secretToken: string;
}

/** What a bot sends, at the pace that Telegram allows. */
export class TelegramSender {
  readonly #options: TelegramSenderOptions;
  /** The first part of the token says which bot it is, and is not secret. */
  readonly botId: string;
  /** When each chat, and each of the last messages, may go. Only of this process. */
  readonly #chats = new Map<string, number>();
  readonly #recent: number[] = [];

  constructor(options: TelegramSenderOptions) {
    this.#options = options;
    this.botId = options.botToken.split(":")[0] ?? "";
  }

  async send(chatId: string, text: string, options: readonly string[] = []): Promise<{ externalId: string }> {
    const asButtons = options.length > 0 && options.every((option) => Buffer.byteLength(option) <= MAX_BUTTON_BYTES);
    const body = asButtons ? text : withList(text, options);
    if (body.length > MAX_TEXT) throw new AppError("invalid_input", "The message is too long for Telegram");

    const { botToken, fetch: request = fetch, timeoutMs = 10_000, clock, wait = (ms: number) => sleep(ms) } = this.#options;
    for (let attempt = 1; ; attempt++) {
      await this.#turn(chatId, wait);
      const answer = await postTo({
        url: `https://api.telegram.org/bot${botToken}/sendMessage`,
        body: {
          chat_id: Number(chatId),
          text: body,
          ...(asButtons ? { reply_markup: { inline_keyboard: options.map((option) => [{ text: option, callback_data: option }]) } } : {}),
        },
        fetch: request,
        timeoutMs,
        now: clock.now(),
      });
      const sent = z.object({ ok: z.literal(true), result: z.object({ message_id: z.int() }) }).safeParse(answer.body);
      if (sent.success) return { externalId: `${this.botId}:${chatId}:${sent.data.result.message_id}` };

      const retry = z.object({ parameters: z.object({ retry_after: z.number() }) }).safeParse(answer.body);
      const waitMs = retry.success ? retry.data.parameters.retry_after * 1000 : answer.retryAfterMs;
      // It was refused, not sent: asking again after the wait is safe.
      if (answer.status === 429 && attempt === 1 && waitMs !== undefined && waitMs <= MAX_WAIT_MS) {
        await wait(waitMs);
        continue;
      }
      if (answer.status < 300) throw new AppError("timeout", "Telegram did not say whether it sent the message", { retryable: false });
      throw refusal(answer.status, "");
    }
  }

  async #turn(chat: string, wait: (ms: number) => Promise<void>): Promise<void> {
    const now = this.#options.clock.now().getTime();
    const oldest = this.#recent.length >= PER_SECOND ? (this.#recent[this.#recent.length - PER_SECOND] ?? 0) : 0;
    const at = Math.max(now, this.#chats.get(chat) ?? 0, oldest + 1000);
    this.#chats.set(chat, at + BETWEEN_TO_ONE_CHAT_MS);
    this.#recent.push(at);
    if (this.#recent.length > PER_SECOND) this.#recent.shift();
    // Chats that are quiet are forgotten.
    if (this.#chats.size > 1000) for (const [key, free] of this.#chats) if (free <= now) this.#chats.delete(key);
    if (at > now) await wait(at - now);
  }
}

export class TelegramChannel implements Channel {
  readonly name = "telegram";
  readonly capabilities = { streaming: false, buttons: true, maxTextLength: MAX_TEXT };
  readonly #options: TelegramOptions;
  readonly #sender: TelegramSender;

  constructor(options: TelegramOptions) {
    this.#options = options;
    this.#sender = new TelegramSender(options);
  }

  async verify(request: RawRequest): Promise<void> {
    const { secretToken } = this.#options;
    if (secretToken === "" || !constantTimeEqual(headerOf(request, "x-telegram-bot-api-secret-token") ?? "", secretToken)) {
      throw new AppError("unauthorized", "The secret token of Telegram is not valid");
    }
  }

  /** Only private chats: in a group, others would read what is about one person. */
  parse(request: RawRequest): InboundMessage[] {
    const read = updateSchema.safeParse(bodyOf(request));
    if (!read.success) return [];
    const { update_id, message, callback_query } = read.data;
    // An update id is of one bot, and a tenant can have two.
    const externalId = `${this.#sender.botId}:${update_id}`;

    if (callback_query?.data !== undefined && callback_query.message?.chat.type === "private") {
      const customer = { channelUserId: String(callback_query.message.chat.id), name: nameOf(callback_query.from) };
      // The update does not say when the button was pressed.
      const { date } = callback_query.message;
      return [
        {
          externalId,
          customer,
          text: callback_query.data,
          sentAt: this.#options.clock.now().toISOString(),
          // Zero when the message is too old for the bot to see it, which is old enough.
          ...(date === undefined ? {} : { askedAt: new Date(date * 1000).toISOString() }),
        },
      ];
    }
    if (message?.chat.type !== "private") return [];
    const written = message.text ?? message.caption ?? "";
    const attachment = ATTACHMENTS.find(([field]) => message[field] !== undefined)?.[1];
    if (written === "" && attachment === undefined) return [];
    return [
      {
        externalId,
        customer: { channelUserId: String(message.chat.id), ...(message.from === undefined ? {} : { name: nameOf(message.from) }) },
        text: written,
        ...(attachment === undefined ? {} : { attachment }),
        sentAt: new Date(message.date * 1000).toISOString(),
      },
    ];
  }

  /** What to answer to the webhook itself, so the button that was pressed stops spinning. */
  acknowledgement(request: RawRequest): { method: "answerCallbackQuery"; callback_query_id: string } | undefined {
    const read = updateSchema.safeParse(bodyOf(request));
    const id = read.success ? read.data.callback_query?.id : undefined;
    return id === undefined ? undefined : { method: "answerCallbackQuery", callback_query_id: id };
  }

  send({ to, text, options }: OutboundMessage): Promise<{ externalId: string }> {
    return this.#sender.send(to.channelUserId, text, options);
  }
}
