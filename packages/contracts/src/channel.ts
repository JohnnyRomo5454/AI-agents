import type { Language, TenantId, Timestamp } from "./common.ts";
import type { ChannelName, Customer } from "./conversation.ts";

export interface RawRequest {
  headers: Record<string, string>;
  /** Exact bytes received: signatures are computed over these. */
  body: Uint8Array;
  query: Record<string, string>;
}

/** Something a customer sent that is not text. The agent knows nothing of it until somebody reads it. */
export type AttachmentKind = "audio" | "image" | "video" | "location" | "document" | "other";

export interface InboundMessage {
  /** The same delivery always gives the same one, and no other message of this tenant and channel has it. */
  externalId: string;
  customer: Customer;
  /** Empty when there is only an attachment. A caption is text. */
  text: string;
  attachment?: AttachmentKind;
  /** For an attachment that the channel can give: what to ask for. It expires, in days. */
  mediaId?: string;
  sentAt: Timestamp;
  /** For a button that was pressed: when the message that had it went out. An old button answers an old question. */
  askedAt?: Timestamp;
}

/** A file that a customer sent. It is read and forgotten. */
export interface Media {
  bytes: Uint8Array;
  /** As the channel says it, without its parameters: "audio/ogg". */
  mediaType: string;
}

export interface OutboundMessage {
  tenantId: TenantId;
  to: Customer;
  text: string;
  language: Language;
  /** Quick answers. A channel without buttons writes them as a numbered list. */
  options?: string[];
  idempotencyKey: string;
}

export interface ChannelCapabilities {
  streaming: boolean;
  buttons: boolean;
  maxTextLength: number;
  /** Hours after the last customer message in which free text is allowed. WhatsApp: 24. */
  replyWindowHours?: number;
}

export interface Channel {
  readonly name: ChannelName;
  readonly capabilities: ChannelCapabilities;
  /** Throws `AppError("unauthorized")` on a bad signature. Runs before any parsing. */
  verify(request: RawRequest): Promise<void>;
  /** One request may bring several messages, or none (delivery receipts). */
  parse(request: RawRequest): InboundMessage[];
  send(message: OutboundMessage): Promise<{ externalId: string }>;
  /** What a customer sent. Without it, this channel gives no files. Throws `AppError("invalid_input")` when it is larger than `maxBytes`. */
  media?(mediaId: string, options: { maxBytes: number; signal: AbortSignal }): Promise<Media>;
}
