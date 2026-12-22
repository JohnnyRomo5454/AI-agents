import type { Language, TenantId, Timestamp } from "./common.ts";
import type { ChannelName, Customer } from "./conversation.ts";

export interface RawRequest {
  headers: Record<string, string>;
  /** Exact bytes received: signatures are computed over these. */
  body: Uint8Array;
  query: Record<string, string>;
}

export interface InboundMessage {
  externalId: string;
  customer: Customer;
  text: string;
  sentAt: Timestamp;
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
