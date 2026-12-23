import { AppError, type DeadJob, type Job, type TenantId, type TenantStore } from "@ai-agents/contracts";
import { iso, json, nowOf, readPage, withoutNulls, type Tenant } from "./tenant.ts";

export interface JobRow {
  tenant_id: string;
  id: string;
  type: string;
  payload: unknown;
  conversation_id: string | null;
  dedupe_key: string | null;
  concurrency_key: string | null;
  run_at: Date;
  attempt: number;
  max_attempts: number;
  claim: number;
  last_error: string | null;
  finished_at: Date | null;
}

export function toJob(row: JobRow): Job {
  const { payload } = row;
  const job = withoutNulls({
    id: row.id,
    tenantId: row.tenant_id as TenantId,
    type: row.type,
    conversationId: row.conversation_id,
    dedupeKey: row.dedupe_key,
    concurrencyKey: row.concurrency_key,
    runAt: iso(row.run_at),
    attempt: row.attempt,
    maxAttempts: row.max_attempts,
  });
  // Not with the others: null is a valid payload.
  return { ...job, payload };
}

const toDeadJob = (row: JobRow): DeadJob => ({
  ...toJob(row),
  error: row.last_error ?? "internal",
  diedAt: iso(row.finished_at ?? row.run_at),
});

const DEFAULT_ATTEMPTS = 5;

export function jobsOf(tenant: Tenant): TenantStore["jobs"] {
  return {
    enqueue: async (job) => {
      const now = nowOf(tenant);
      const { rows: created } = await tenant.query<{ id: string }>(
        `insert into jobs
           (tenant_id, id, type, payload, conversation_id, dedupe_key, concurrency_key, run_at, max_attempts, created_at)
         values ($1, $2, $3, $4::jsonb, $5, $6, $7, $8::timestamptz, $9::int, $10::timestamptz)
         on conflict (tenant_id, dedupe_key) do nothing
         returning id`,
        tenant.newId("job"),
        job.type,
        json(job.payload),
        job.conversationId ?? null,
        job.dedupeKey ?? null,
        job.concurrencyKey ?? null,
        job.runAt ?? now,
        job.maxAttempts ?? DEFAULT_ATTEMPTS,
        now,
      );
      if (created[0] !== undefined) return { id: created[0].id, created: true };
      const { rows: existing } = await tenant.query<{ id: string }>(
        "select id from jobs where tenant_id = $1 and dedupe_key = $2",
        job.dedupeKey,
      );
      if (existing[0] === undefined) throw new AppError("unavailable", "The job was deleted while it was queued again");
      return { id: existing[0].id, created: false };
    },

    listDead: (request) =>
      readPage(tenant, {
        select: "*",
        from: "jobs",
        sortAt: "finished_at",
        where: ["status = 'dead'"],
        request,
        map: toDeadJob,
      }),

    retry: async (id) => {
      const { count } = await tenant.query(
        `update jobs set status = 'queued', attempt = 0, run_at = $3::timestamptz, finished_at = null
         where tenant_id = $1 and id = $2 and status = 'dead'`,
        id,
        nowOf(tenant),
      );
      if (count > 0) return;
      const { count: exists } = await tenant.query("select 1 from jobs where tenant_id = $1 and id = $2", id);
      if (exists === 0) throw new AppError("not_found", `There is no job ${id}`);
      throw new AppError("conflict", "Only a job that failed for good can be tried again");
    },
  };
}
