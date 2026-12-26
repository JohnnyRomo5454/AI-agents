export type MessengerName = "telegram" | "email" | "whatsapp" | "sms";

export interface TextMessage {
  /** A chat of Telegram, an email, or a phone as "+15125550142". */
  to: string;
  /** The title of an email. The others have none. */
  subject?: string;
  text: string;
  /**
   * The same thing, as the values of a template that was approved before, in its order. WhatsApp takes nothing else
   * from a business that starts to talk.
   */
  values?: readonly string[];
  /** The same message, sent again, arrives once. Not every provider can promise it: then an answer that got lost is not tried again. */
  idempotencyKey: string;
}

/**
 * Sends one message outside of a conversation: a notice for the team, or a text that a customer agreed to receive.
 * A `Channel` answers who wrote first; this one starts.
 *
 * Throws `AppError("forbidden")` when that person asked for no more messages, or the provider does not let us write
 * to them, and `AppError("timeout")` without `retryable` when nobody knows whether it was sent.
 */
export interface Messenger {
  readonly name: MessengerName;
  send(message: TextMessage): Promise<{ externalId: string }>;
}
