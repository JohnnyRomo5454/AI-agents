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
  /** For whoever goes: the address, how to enter. */
  notes?: string;
  status: "confirmed" | "cancelled";
}

export interface CalendarPort {
  readonly name: string;
  /** Free times, in order. Every one of them can be booked as it is. Throws `AppError("not_found")` when nobody gives that service. */
  findSlots(tenantId: TenantId, input: { service: string; from: Timestamp; to: Timestamp }): Promise<Slot[]>;
  /** Throws `AppError("conflict")` when someone took the slot. Same key, same booking. */
  book(
    tenantId: TenantId,
    input: Omit<Booking, "id" | "status">,
    idempotencyKey: string,
  ): Promise<Booking>;
  /** Moves a booking in one step: it never leaves two, nor none. Throws `AppError("conflict")` when the new time is taken, and the old one stays. */
  reschedule(tenantId: TenantId, bookingId: string, to: Slot, idempotencyKey: string): Promise<Booking>;
  /** By the phone, the email or both that it was made with, whatever its form. The cancelled ones also come. */
  findBookings(tenantId: TenantId, input: { phone?: string; email?: string }): Promise<Booking[]>;
  /** Cancelling it twice is the same as once. */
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

/** An order, a job or a visit that a customer already has. */
export interface OrderRecord {
  code: string;
  /** "Deep cleaning, 2 bedrooms". */
  service: string;
  status: "scheduled" | "in_progress" | "done" | "cancelled";
  startsAt?: Timestamp;
  /** To check who is asking. It never leaves the tool that checks it. */
  owner: { phone?: string; email?: string };
}

export interface OrderPort {
  readonly name: string;
  /** Capital letters and spaces around the code do not matter. null when there is none. */
  find(tenantId: TenantId, code: string): Promise<OrderRecord | null>;
}
