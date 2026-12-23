import type { HandoffReason, NumberedCitation, PendingApproval } from "./agent.ts";
import type { Language, Timestamp } from "./common.ts";

export type ChannelName = "web" | "whatsapp" | "telegram" | "voice" | "email";

/**
 * - `ai`: the agent answers
 * - `waiting_human`: handed off, nobody has taken it yet; the agent stays silent
 * - `human`: a person answers; the agent stays silent
 * - `closed`: a new message opens another conversation
 */
export type ConversationStatus = "ai" | "waiting_human" | "human" | "closed";

export interface Customer {
  /** Id inside the channel: phone, Telegram user, signed web visitor. */
  channelUserId: string;
  name?: string;
  email?: string;
  phone?: string;
}

export interface Conversation {
  id: string;
  channel: ChannelName;
  agentId: string;
  agentVersion: number;
  customer: Customer;
  language: Language;
  status: ConversationStatus;
  handoffReason?: HandoffReason;
  pendingApproval?: PendingApproval;
  createdAt: Timestamp;
  lastMessageAt: Timestamp;
}

export interface Message {
  id: string;
  conversationId: string;
  /** `staff` is a person from the business. */
  author: "customer" | "agent" | "staff" | "system";
  text: string;
  citations: NumberedCitation[];
  /** Id given by the channel. Unique per tenant and channel: the same delivery twice is one message. */
  externalId?: string;
  runId?: string;
  createdAt: Timestamp;
}
