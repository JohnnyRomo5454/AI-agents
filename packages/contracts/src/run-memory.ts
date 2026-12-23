import type { PendingApproval } from "./agent.ts";
import type { TenantId, Timestamp } from "./common.ts";

/** What an agent run needs somebody to remember, so that it can be cut and processed again without harm. */

export interface ConversationRef {
  tenantId: TenantId;
  conversationId: string;
}

/** One pending approval per conversation. */
export interface ApprovalStore {
  /** Also returns it when it has expired: whoever asks decides what to say about it. */
  get(ref: ConversationRef): Promise<PendingApproval | null>;
  /** Replaces the previous one. */
  set(ref: ConversationRef, approval: PendingApproval): Promise<void>;
  /** Atomic: of two calls at the same time, only one receives it. null when it changed or was already taken. */
  take(ref: ConversationRef, approvalId: string): Promise<PendingApproval | null>;
}

export interface ActionStart {
  /** The idempotency key that the other system also receives. */
  key: string;
  conversationId: string;
  runId: string;
  tool: string;
  input: unknown;
}

export interface ActionOutcome {
  ok: boolean;
  content: string;
}

export interface ActionRecord extends ActionStart {
  /** Absent: it started and nobody knows how it ended. */
  outcome?: ActionOutcome;
}

/** An action in doubt, for the person who has to find out what happened. */
export interface OpenAction extends ActionStart {
  startedAt: Timestamp;
}

/**
 * The memory of every action that reached the outside world. Written before acting, so a process that dies
 * halfway leaves a trace and nobody repeats a booking, a message or a charge.
 */
export interface ActionLedger {
  /** Atomic. `created: false` returns what was already there. */
  begin(tenantId: TenantId, action: ActionStart): Promise<{ created: boolean; record: ActionRecord }>;
  /** Only the first outcome counts: a late process never changes what a person already checked. */
  finish(tenantId: TenantId, key: string, outcome: ActionOutcome): Promise<void>;
  /** Oldest first. */
  ofConversation(ref: ConversationRef): Promise<ActionRecord[]>;
}

export interface BudgetReservation {
  /** Replaces the estimate with the real cost, once. */
  settle(actualUsd: number): Promise<void>;
}

/**
 * The daily budget of a tenant, per UTC day. Reserves the estimate before spending it, so two runs at the same
 * time cannot both use the last dollar. null means that there is not enough left.
 */
export type ReserveBudget = (tenantId: TenantId, estimatedUsd: number) => Promise<BudgetReservation | null>;
