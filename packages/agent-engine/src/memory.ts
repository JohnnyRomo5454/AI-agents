import type {
  ActionLedger,
  ActionOutcome,
  ActionRecord,
  ActionStart,
  ApprovalStore,
  Clock,
  ConversationRef,
  PendingApproval,
  ReserveBudget,
  TenantId,
} from "@ai-agents/contracts";

/** What a run remembers, kept in memory. For tests and demos: the real one is in `packages/storage`. */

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
  /** In the order in which they started. */
  readonly #records = new Map<string, { ref: string; record: ActionRecord }>();

  async begin(tenantId: TenantId, action: ActionStart): Promise<{ created: boolean; record: ActionRecord }> {
    const id = JSON.stringify([tenantId, action.key]);
    const existing = this.#records.get(id);
    if (existing !== undefined) return { created: false, record: structuredClone(existing.record) };
    this.#records.set(id, { ref: refKey({ tenantId, ...action }), record: structuredClone(action) });
    return { created: true, record: structuredClone(action) };
  }

  async finish(tenantId: TenantId, key: string, outcome: ActionOutcome): Promise<void> {
    const found = this.#records.get(JSON.stringify([tenantId, key]));
    if (found !== undefined) found.record.outcome ??= { ...outcome };
  }

  async ofConversation(wanted: ConversationRef): Promise<ActionRecord[]> {
    const found = [...this.#records.values()].filter(({ ref }) => ref === refKey(wanted));
    return structuredClone(found.map(({ record }) => record));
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
