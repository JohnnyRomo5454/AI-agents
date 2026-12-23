import {
  AppError,
  type ActionLedger,
  type ActionOutcome,
  type ActionRecord,
  type ApprovalStore,
  type OpenAction,
  type PendingApproval,
  type ReserveBudget,
  type TenantId,
  type TenantStore,
  type TraceSink,
} from "@ai-agents/contracts";
import { takeApproval } from "./conversations.ts";
import { iso, json, nowOf, plainText, readPage, type Tenant } from "./tenant.ts";

/** Runs `work` in its own transaction: what an agent remembers must be safe before it goes on. */
export type InTransaction = <T>(tenantId: TenantId, work: (tenant: Tenant) => Promise<T>) => Promise<T>;

interface ActionRow {
  key: string;
  conversation_id: string;
  run_id: string;
  tool: string;
  input: unknown;
  outcome: ActionOutcome | null;
  started_at: Date;
}

const ACTION_COLUMNS = "key, conversation_id, run_id, tool, input, outcome, started_at";

const toAction = (row: ActionRow): ActionRecord => ({
  key: row.key,
  conversationId: row.conversation_id,
  runId: row.run_id,
  tool: row.tool,
  input: row.input,
  ...(row.outcome === null ? {} : { outcome: row.outcome }),
});

async function finishAction(tenant: Tenant, key: string, { ok, content }: ActionOutcome): Promise<boolean> {
  const { count } = await tenant.query(
    "update actions set outcome = $3::jsonb, finished_at = $4::timestamptz where tenant_id = $1 and key = $2 and outcome is null",
    key,
    json({ ok, content }),
    nowOf(tenant),
  );
  return count > 0;
}

export function approvalsIn(run: InTransaction): ApprovalStore {
  return {
    get: ({ tenantId, conversationId }) =>
      run(tenantId, async (tenant) => {
        const { rows } = await tenant.query<{ approval: PendingApproval | null }>(
          "select pending_approval as approval from conversations where tenant_id = $1 and id = $2",
          conversationId,
        );
        return rows[0]?.approval ?? null;
      }),
    set: ({ tenantId, conversationId }, approval) =>
      run(tenantId, async (tenant) => {
        const { count } = await tenant.query(
          "update conversations set pending_approval = $3::jsonb where tenant_id = $1 and id = $2",
          conversationId,
          json(approval),
        );
        if (count === 0) throw new AppError("not_found", `There is no conversation ${conversationId}`);
      }),
    take: ({ tenantId, conversationId }, approvalId) => run(tenantId, (tenant) => takeApproval(tenant, conversationId, approvalId)),
  };
}

export function ledgerIn(run: InTransaction): ActionLedger {
  return {
    begin: (tenantId, action) =>
      run(tenantId, async (tenant) => {
        const { count } = await tenant.query(
          `insert into actions (tenant_id, key, conversation_id, run_id, tool, input, started_at)
           values ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz)
           on conflict (tenant_id, key) do nothing`,
          action.key,
          action.conversationId,
          action.runId,
          action.tool,
          json(action.input),
          nowOf(tenant),
        );
        const { rows } = await tenant.query<ActionRow>(`select ${ACTION_COLUMNS} from actions where tenant_id = $1 and key = $2`, action.key);
        if (rows[0] === undefined) throw new AppError("unavailable", "The action was deleted while it started");
        return { created: count > 0, record: toAction(rows[0]) };
      }),
    finish: (tenantId, key, outcome) => run(tenantId, async (tenant) => void (await finishAction(tenant, key, outcome))),
    ofConversation: ({ tenantId, conversationId }) =>
      run(tenantId, async (tenant) => {
        const { rows } = await tenant.query<ActionRow>(
          `select ${ACTION_COLUMNS} from actions where tenant_id = $1 and conversation_id = $2 order by seq`,
          conversationId,
        );
        return rows.map(toAction);
      }),
  };
}

/** For the people of the business: the actions that somebody must check. */
export function actionsOf(tenant: Tenant): TenantStore["actions"] {
  return {
    listOpen: (request) =>
      readPage(tenant, {
        select: ACTION_COLUMNS,
        from: "actions",
        sortAt: "started_at",
        sortId: "key",
        oldestFirst: true,
        where: ["outcome is null"],
        request,
        map: (row: ActionRow): OpenAction => ({ ...toAction(row), startedAt: iso(row.started_at) }),
      }),
    close: async (key, outcome) => {
      if (await finishAction(tenant, key, outcome)) return;
      const { count } = await tenant.query("select 1 from actions where tenant_id = $1 and key = $2", key);
      if (count === 0) throw new AppError("not_found", "There is no such action");
      throw new AppError("conflict", "That action already has an outcome");
    },
  };
}

export function traceIn(run: InTransaction): TraceSink {
  return {
    record: (step) =>
      run(step.tenantId, async (tenant) => {
        await tenant.query(
          `insert into trace_steps
             (tenant_id, conversation_id, run_id, index, kind, name, started_at, ms, ok, usage, cost_usd, detail)
           values ($1, $2, $3, $4::int, $5, $6, $7::timestamptz, $8::int, $9::boolean, $10::jsonb, $11::numeric, $12::jsonb)`,
          step.conversationId,
          step.runId,
          step.index,
          step.kind,
          plainText(step.name),
          step.startedAt,
          Math.round(step.ms),
          step.ok,
          step.usage === undefined ? null : json(step.usage),
          step.costUsd === undefined ? null : String(step.costUsd),
          json(step.detail),
        );
      }),
  };
}

const usd = (amount: number): string => {
  if (!Number.isFinite(amount) || amount < 0) throw new AppError("invalid_input", "A cost must be zero or more");
  return String(amount);
};

/** `share`: the part of the daily budget that this use may reach, so that what is left is for the others. */
export function budgetIn(run: InTransaction, share = 1): ReserveBudget {
  return async (tenantId, estimatedUsd) => {
    const estimate = usd(estimatedUsd);
    const day = await run(tenantId, async (tenant) => {
      const today = nowOf(tenant).slice(0, 10);
      await tenant.query("insert into daily_spending (tenant_id, day) values ($1, $2::date) on conflict (tenant_id, day) do nothing", today);
      // One statement: the row is locked, and the limit is checked again against what the previous one left.
      const { count } = await tenant.query(
        `update daily_spending s set spent_usd = s.spent_usd + $3::numeric
         from tenants t
         where s.tenant_id = $1 and s.day = $2::date and t.tenant_id = $1 and s.spent_usd + $3::numeric <= t.daily_budget_usd * $4::numeric`,
        today,
        estimate,
        share,
      );
      return count > 0 ? today : null;
    });
    if (day === null) return null;

    let settled = false;
    return {
      settle: async (actualUsd) => {
        const actual = usd(actualUsd);
        if (settled) return;
        settled = true;
        await run(tenantId, (tenant) =>
          tenant.query(
            "update daily_spending set spent_usd = greatest(0, spent_usd + $3::numeric - $4::numeric) where tenant_id = $1 and day = $2::date",
            day,
            actual,
            estimate,
          ),
        );
      },
    };
  };
}

export function costsOf(tenant: Tenant): TenantStore["costs"] {
  return {
    add: async (entry) => {
      await tenant.query(
        `insert into costs (tenant_id, run_id, kind, provider, model, cost_usd, at)
         values ($1, $2, $3, $4, $5, $6::numeric, $7::timestamptz)`,
        entry.runId ?? null,
        entry.kind,
        entry.provider,
        entry.model,
        usd(entry.costUsd),
        entry.at,
      );
    },
    totalSince: async (since) => {
      const { rows } = await tenant.query<{ total: number }>(
        "select coalesce(sum(cost_usd), 0)::float8 as total from costs where tenant_id = $1 and at >= $2::timestamptz",
        since,
      );
      return rows[0]?.total ?? 0;
    },
  };
}
