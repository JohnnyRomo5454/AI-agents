import { AsyncLocalStorage } from "node:async_hooks";
import {
  AppError,
  type ActionLedger,
  type ApprovalStore,
  type CallStore,
  type DocumentStore,
  type ConnectionStore,
  type Coordinator,
  type Clock,
  type ReserveBudget,
  type Storage,
  type TenantId,
  type TenantStore,
  type TraceSink,
} from "@ai-agents/contracts";
import { toAppError, type IdGenerator, type Logger } from "@ai-agents/core";
import { z } from "zod";
import { agentsOf, type BlueprintCatalog } from "./agents.ts";
import { callsIn } from "./calls.ts";
import { connectionStoreIn, coordinatorIn } from "./connections.ts";
import { conversationsOf, historyOf, messagesOf } from "./conversations.ts";
import type { Database, Sql } from "./database.ts";
import { documentStoreIn } from "./document-store.ts";
import { documentsOf } from "./documents.ts";
import { jobsOf } from "./jobs.ts";
import { knowledgeOf } from "./knowledge.ts";
import { readMigrations } from "./migrate.ts";
import { cleanTenant, privacyOf, type Cleaned } from "./privacy.ts";
import { serverOf, type ServerStore } from "./server.ts";
import { actionsOf, approvalsIn, budgetIn, costsOf, ledgerIn, traceIn } from "./run-memory.ts";
import { nowOf, tenantOf, type Tenant, iso } from "./tenant.ts";

export interface StorageOptions {
  db: Database;
  clock: Clock;
  ids: IdGenerator;
  logger: Logger;
  catalog: BlueprintCatalog;
}

const tenantIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);

/** For what is counted before knowing which business is asked. No business can have this id. */
export const PLATFORM = "platform" as TenantId;

const settingsSchema = z.object({
  name: z.string().trim().min(1).max(200),
  /** What its agents can spend per UTC day. */
  dailyBudgetUsd: z.number().min(0).max(100_000),
  /** Older conversations and documents are deleted. null keeps everything. */
  retentionDays: z.int().min(1).max(3650).nullable(),
  /** The part of the daily budget from which the business is warned. Absent: it does not change, 0.8 at first. */
  alertShare: z.number().min(0.01).max(1).optional(),
});

export type TenantSettings = z.infer<typeof settingsSchema>;

interface Scope {
  tenantId: TenantId;
  /** Its transaction is still open. */
  isOpen: boolean;
}

/** The tenant that the current code works for. It follows the calls, also through `await`. */
const scope = new AsyncLocalStorage<Scope>();

export interface Operations {
  deadJobs: number;
  /** Jobs that could run now and wait. */
  dueJobs: number;
  oldestDueSeconds: number;
  tenants: { tenantId: TenantId; unattended: number; budgetUsed: number }[];
}

export class PostgresStorage implements Storage {
  /** What the agent engine needs somebody to remember. Each call is its own transaction. */
  readonly approvals: ApprovalStore;
  readonly ledger: ActionLedger;
  readonly reserveBudget: ReserveBudget;
  readonly trace: TraceSink;
  /** What the voice gateway needs somebody to remember. */
  readonly calls: CallStore;
  /** What the document process needs somebody to remember. */
  readonly documents: DocumentStore;
  readonly connections: ConnectionStore;
  readonly coordinator: Coordinator;
  readonly #options: StorageOptions;

  constructor(options: StorageOptions) {
    this.#options = options;
    const run = <T>(tenantId: TenantId, work: (tenant: Tenant) => Promise<T>): Promise<T> => this.#run(tenantId, work);
    this.approvals = approvalsIn(run);
    this.ledger = ledgerIn(run);
    this.reserveBudget = budgetIn(run);
    this.trace = traceIn(run);
    this.calls = callsIn(run);
    this.documents = documentStoreIn(run);
    this.connections = connectionStoreIn(run);
    this.coordinator = coordinatorIn(run);
  }

  /** A budget that stops at this part of the day's: for work that can wait, such as reading documents. */
  reserveBudgetUpTo(share: number): ReserveBudget {
    return budgetIn((tenantId, work) => this.#run(tenantId, work), share);
  }

  forTenant<T>(tenantId: TenantId, work: (store: TenantStore) => Promise<T>): Promise<T> {
    return this.#run(tenantId, (tenant) => work(this.#storeOf(tenant)));
  }

  /** The same transaction, with what only the server uses. */
  forServer<T>(tenantId: TenantId, work: (store: TenantStore, server: ServerStore) => Promise<T>): Promise<T> {
    return this.#run(tenantId, (tenant) => work(this.#storeOf(tenant), serverOf(tenant)));
  }

  #storeOf(tenant: Tenant): TenantStore {
    return {
      agents: agentsOf(tenant, this.#options.catalog),
      conversations: conversationsOf(tenant),
      messages: messagesOf(tenant),
      history: historyOf(tenant),
      actions: actionsOf(tenant),
      documents: documentsOf(tenant),
      knowledge: knowledgeOf(tenant),
      jobs: jobsOf(tenant),
      costs: costsOf(tenant),
      privacy: privacyOf(tenant),
    };
  }

  /** Whether the database answers and every migration of this program was applied. */
  async isReady(): Promise<boolean> {
    const wanted = await readMigrations();
    const { rows } = await this.#options.db.transaction((sql) => sql.query<{ applied: number }>("select count(*)::int as applied from schema_migrations"));
    return (rows[0]?.applied ?? 0) >= wanted.length;
  }

  /** How the work is going, across every business: counts, never what anybody wrote. */
  async operations(unattendedAfterMs: number): Promise<Operations> {
    const now = this.#options.clock.now();
    const { jobs, tenants } = await this.forWorker(async (sql) => ({
      jobs: (
        await sql.query<{ dead: number; due: number; since: Date | string | null }>(
          `select count(*) filter (where status = 'dead')::int as dead,
                  count(*) filter (where status = 'queued' and run_at <= $1::timestamptz)::int as due,
                  min(run_at) filter (where status = 'queued' and run_at <= $1::timestamptz) as since
           from jobs`,
          [iso(now)],
        )
      ).rows[0],
      tenants: (await sql.query<{ tenant_id: string }>("select tenant_id from tenants order by tenant_id")).rows,
    }));
    const waitingSince = iso(new Date(now.getTime() - unattendedAfterMs));
    const each: Operations["tenants"] = [];
    for (const { tenant_id } of tenants) {
      const tenantId = tenant_id as TenantId;
      const found = await this.#run(tenantId, async (tenant) => {
        const { rows } = await tenant.query<{ unattended: number; used: number }>(
          `select
             (select count(*) from conversations where tenant_id = $1 and status = 'waiting_human' and handoff_at < $2::timestamptz)::int as unattended,
             coalesce((select d.spent_usd / nullif(t.daily_budget_usd, 0) from daily_spending d join tenants t on t.tenant_id = d.tenant_id
                       where d.tenant_id = $1 and d.day = $3::date), 0)::float8 as used`,
          waitingSince,
          iso(now).slice(0, 10),
        );
        return rows[0];
      });
      each.push({ tenantId, unattended: found?.unattended ?? 0, budgetUsed: found?.used ?? 0 });
    }
    const since = jobs?.since ?? null;
    return { deadJobs: jobs?.dead ?? 0, dueJobs: jobs?.due ?? 0, oldestDueSeconds: since === null ? 0 : Math.max(0, (now.getTime() - new Date(since).getTime()) / 1000), tenants: each };
  }

  /** Creates the tenant, or changes its settings. */
  async saveTenant(tenantId: TenantId, settings: TenantSettings): Promise<void> {
    if (tenantId === PLATFORM) throw new AppError("invalid_input", `"${PLATFORM}" is a reserved id: choose another one`);
    const parsed = settingsSchema.safeParse(settings);
    if (!parsed.success) throw new AppError("invalid_input", `The tenant is not valid. ${z.prettifyError(parsed.error)}`);
    const { name, dailyBudgetUsd, retentionDays, alertShare } = parsed.data;
    await this.#run(tenantId, (tenant) =>
      tenant.query(
        `insert into tenants (tenant_id, name, daily_budget_usd, retention_days, created_at, alert_share)
         values ($1, $2, $3::numeric, $4::int, $5::timestamptz, coalesce($6::numeric, 0.8))
         on conflict (tenant_id) do update set
           name = excluded.name, daily_budget_usd = excluded.daily_budget_usd, retention_days = excluded.retention_days,
           alert_share = coalesce($6::numeric, tenants.alert_share)`,
        name,
        String(dailyBudgetUsd),
        retentionDays,
        nowOf(tenant),
        alertShare === undefined ? null : String(alertShare),
      ),
    );
  }

  /**
   * Changes only what it is given, in one statement: two people who save different settings at the same time do
   * not put back what the other one changed.
   */
  async changeTenant(tenantId: TenantId, change: Partial<TenantSettings>): Promise<void> {
    const parsed = settingsSchema.partial().safeParse(change);
    if (!parsed.success) throw new AppError("invalid_input", `The tenant is not valid. ${z.prettifyError(parsed.error)}`);
    const { name, dailyBudgetUsd, retentionDays, alertShare } = parsed.data;
    await this.#run(tenantId, async (tenant) => {
      const { count } = await tenant.query(
        `update tenants set
           name = coalesce($2, name), daily_budget_usd = coalesce($3::numeric, daily_budget_usd), alert_share = coalesce($4::numeric, alert_share),
           retention_days = case when $5 then $6::int else retention_days end
         where tenant_id = $1`,
        name ?? null,
        dailyBudgetUsd === undefined ? null : String(dailyBudgetUsd),
        alertShare === undefined ? null : String(alertShare),
        // null is a value of its own here: it keeps everything.
        retentionDays !== undefined,
        retentionDays ?? null,
      );
      if (count === 0) throw new AppError("not_found", "There is no such business");
    });
  }

  getTenant(tenantId: TenantId): Promise<TenantSettings | null> {
    return this.#run(tenantId, async (tenant) => {
      const { rows } = await tenant.query<TenantSettings>(
        `select name, daily_budget_usd::float8 as "dailyBudgetUsd", retention_days as "retentionDays", alert_share::float8 as "alertShare" from tenants where tenant_id = $1`,
      );
      return rows[0] ?? null;
    });
  }

  /** Deletes what is too old, tenant by tenant. For a daily task: running it twice does no harm. */
  async cleanUp(): Promise<Cleaned> {
    const total: Cleaned = { conversations: 0, documents: 0, jobs: 0 };
    const tenants = await this.forWorker((sql) => sql.query<{ tenant_id: string }>("select tenant_id from tenants order by tenant_id"));
    for (const tenantId of [...tenants.rows.map((row) => row.tenant_id as TenantId), PLATFORM]) {
      try {
        const cleaned = await cleanTenant((work) => this.#run(tenantId, work));
        total.conversations += cleaned.conversations;
        total.documents += cleaned.documents;
        total.jobs += cleaned.jobs;
      } catch (error) {
        // One tenant never stops the others.
        this.#options.logger.error("Old data could not be deleted", { tenantId, error: toAppError(error) });
      }
    }
    return total;
  }

  /** Code called from `work` can only open transactions of this tenant. The worker runs every job inside it. */
  insideTenant<T>(tenantId: TenantId, work: () => Promise<T>): Promise<T> {
    return scope.run({ tenantId, isOpen: false }, work);
  }

  /** Only for the job worker: a role that sees the jobs of every tenant and nothing else. */
  forWorker<T>(work: (sql: Sql) => Promise<T>): Promise<T> {
    return this.#options.db.transaction(async (sql) => {
      await sql.query("select set_config('role', 'ai_agents_worker', true)");
      return work(sql);
    });
  }

  async #run<T>(tenantId: TenantId, work: (tenant: Tenant) => Promise<T>): Promise<T> {
    if (!tenantIdSchema.safeParse(tenantId).success) throw new AppError("invalid_input", "The tenant id is not valid");
    const outer = scope.getStore();
    if (outer !== undefined && outer.tenantId !== tenantId) {
      throw new AppError("forbidden", "This code works for another tenant");
    }
    // It would wait for a second connection while holding the first one, and with one connection, forever.
    if (outer?.isOpen) throw new AppError("internal", "A transaction is already open here: use its store instead of opening another");

    const { db, clock, ids } = this.#options;
    const inner: Scope = { tenantId, isOpen: true };
    return scope.run(inner, async () => {
      try {
        return await db.transaction(async (sql) => {
          // Both last until the end of the transaction, so nothing stays in a connection that others will use.
          await sql.query("select set_config('role', 'ai_agents_app', true), set_config('app.tenant_id', $1, true)", [tenantId]);
          return work(tenantOf({ id: tenantId, sql, clock, newId: ids }));
        });
      } finally {
        inner.isOpen = false;
      }
    });
  }
}
