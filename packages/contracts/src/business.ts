import type { TenantId, Timestamp } from "./common.ts";

/** Doors to the systems of the client. Agents reach them only through tools. */

export interface Slot {
  startsAt: Timestamp;
  endsAt: Timestamp;
}

export interface Booking extends Slot {
  id: string;
  service: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  status: "confirmed" | "cancelled";
}

export interface CalendarPort {
  readonly name: string;
  findSlots(tenantId: TenantId, input: { service: string; from: Timestamp; to: Timestamp }): Promise<Slot[]>;
  /** Throws `AppError("conflict")` when someone took the slot. Same key, same booking. */
  book(
    tenantId: TenantId,
    input: Omit<Booking, "id" | "status">,
    idempotencyKey: string,
  ): Promise<Booking>;
  findBookings(tenantId: TenantId, input: { phone?: string; email?: string }): Promise<Booking[]>;
  cancel(tenantId: TenantId, bookingId: string, idempotencyKey: string): Promise<Booking>;
}

export interface LeadInput {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  service?: string;
  message: string;
  /** "ai-agent:web", "ai-agent:voice". */
  source: string;
  conversationId: string;
}

/** The AI-automation repo is one implementation; a plain signed webhook is another. */
export interface CrmPort {
  readonly name: string;
  createLead(tenantId: TenantId, lead: LeadInput, idempotencyKey: string): Promise<{ externalId: string }>;
  addNote(tenantId: TenantId, input: { leadId: string; body: string }, idempotencyKey: string): Promise<void>;
}
