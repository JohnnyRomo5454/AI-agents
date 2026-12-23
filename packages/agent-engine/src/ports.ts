import type { Clock, PendingApproval, TenantId } from "@ai-agents/contracts";

/** What the engine needs somebody to remember. The versions in memory are for tests and demos. */

export interface ConversationRef {
  tenantId: TenantId;
  conversationId: string;
}

/** One pending approval per conversation, like `TenantStore.conversations`. */
export interface ApprovalStore {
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

/**
 * The memory of every action that reached the outside world. Written before acting, so a process that dies
 * halfway leaves a trace and nobody repeats a booking, a message or a charge.
 */
export interface ActionLedger {
  /** Atomic. `created: false` returns what was already there. */
  begin(tenantId: TenantId, action: ActionStart): Promise<{ created: boolean; record: ActionRecord }>;
  finish(tenantId: TenantId, key: string, outcome: ActionOutcome): Promise<void>;
  /** Oldest first. */
  ofConversation(ref: ConversationRef): Promise<ActionRecord[]>;
}

export interface BudgetReservation {
  /** Replaces the estimate with the real cost. */
  settle(actualUsd: number): Promise<void>;
}

/**
 * The daily budget of a tenant. Reserves the estimate before spending it, so two runs at the same time
 * cannot both use the last dollar. null means that there is not enough left.
 */
export type ReserveBudget = (tenantId: TenantId, estimatedUsd: number) => Promise<BudgetReservation | null>;

const refKey = ({ tenantId, conversationId }: ConversationRef): string => JSON.stringify([tenantId, conversationId]);

export class MemoryApprovals implements ApprovalStore {
  readonly #pending = new Map<string, PendingApproval>();

  async get(ref: ConversationRef): Promise<PendingApproval | null> {
    return structuredClone(this.#pending.get(refKey(ref)) ?? null);
  }

  async set(ref: ConversationRef, approval: PendingApproval): Promise<void> {
    this.#pending.set(refKey(ref), structuredClone(approval));
  }

  async take(ref: ConversationRef, approvalId: string): Promise<PendingApproval | null> {
    const found = this.#pending.get(refKey(ref));
    if (found?.id !== approvalId) return null;
    this.#pending.delete(refKey(ref));
    return found;
  }
}

export class MemoryLedger implements ActionLedger {
  readonly #records = new Map<string, ActionRecord & { tenantId: TenantId }>();

  async begin(tenantId: TenantId, action: ActionStart): Promise<{ created: boolean; record: ActionRecord }> {
    const id = JSON.stringify([tenantId, action.key]);
    const existing = this.#records.get(id);
    if (existing !== undefined) return { created: false, record: structuredClone(existing) };
    this.#records.set(id, { tenantId, ...structuredClone(action) });
    return { created: true, record: structuredClone(action) };
  }

  async finish(tenantId: TenantId, key: string, outcome: ActionOutcome): Promise<void> {
    const record = this.#records.get(JSON.stringify([tenantId, key]));
    if (record !== undefined) record.outcome = { ...outcome };
  }

  async ofConversation(ref: ConversationRef): Promise<ActionRecord[]> {
    const wanted = refKey(ref);
    return structuredClone([...this.#records.values()].filter((record) => refKey(record) === wanted));
  }
}

/** The same limit for every tenant, counted per UTC day. */
export function memoryBudget(limitUsd: number, clock: Clock): ReserveBudget {
  const spent = new Map<string, number>();
  return async (tenantId, estimatedUsd) => {
    const day = JSON.stringify([tenantId, clock.now().toISOString().slice(0, 10)]);
    const add = (usd: number): void => void spent.set(day, (spent.get(day) ?? 0) + usd);
    if ((spent.get(day) ?? 0) + estimatedUsd > limitUsd) return null;
    add(estimatedUsd);
    let settled = false;
    return {
      settle: async (actualUsd) => {
        if (!settled) add(actualUsd - estimatedUsd);
        settled = true;
      },
    };
  };
}
