import type { Language, TenantId, Timestamp } from "./common.ts";
import type { ChannelName, Customer } from "./conversation.ts";

export interface RawRequest {
  headers: Record<string, string>;
  /** Exact bytes received: signatures are computed over these. */
  body: Uint8Array;
  query: Record<string, string>;
}

/** Something a customer sent that the agent cannot read. */
export type AttachmentKind = "audio" | "image" | "video" | "location" | "document" | "other";

export interface InboundMessage {
  /** The same delivery always gives the same one, and no other message of this tenant and channel has it. */
  externalId: string;
  customer: Customer;
  /** Empty when there is only an attachment. A caption is text. */
  text: string;
  attachment?: AttachmentKind;
  sentAt: Timestamp;
  /** For a button that was pressed: when the message that had it went out. An old button answers an old question. */
  askedAt?: Timestamp;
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
}
