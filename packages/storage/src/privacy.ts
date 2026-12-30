import type { TenantStore } from "@ai-agents/contracts";
import { iso, type Tenant } from "./tenant.ts";

/** Tables with rows of one conversation. A test compares this list with the database. */
export const OF_A_CONVERSATION = ["messages", "history", "actions", "trace_steps", "jobs", "documents", "document_files", "deliveries", "conversation_events", "call_requests", "calls", "unanswered_questions", "customer_texts", "visit_texts"] as const;

/**
 * What these calls used goes on counting for the month of the business, without anything of who called. Before they are
 * deleted, in the same transaction.
 */
async function keepUsage(tenant: Tenant, conversations: readonly string[]): Promise<void> {
  await tenant.query(
    `insert into erased_usage (tenant_id, hour, calls, seconds, cost_usd, priced_seconds)
     select tenant_id, date_trunc('hour', started_at), count(*)::int,
            coalesce(sum((ending ->> 'durationSeconds')::float8), 0),
            coalesce(sum((ending ->> 'costUsd')::float8), 0),
            coalesce(sum((ending ->> 'durationSeconds')::float8) filter (where ending ? 'costUsd'), 0)
     from calls where tenant_id = $1 and conversation_id = any ($2::text[]) and ending is not null
     group by 1, 2
     on conflict (tenant_id, hour) do update set
       calls = erased_usage.calls + excluded.calls,
       seconds = erased_usage.seconds + excluded.seconds,
       cost_usd = erased_usage.cost_usd + excluded.cost_usd,
       priced_seconds = erased_usage.priced_seconds + excluded.priced_seconds`,
    conversations,
  );
}

export function privacyOf(tenant: Tenant): TenantStore["privacy"] {
  return {
    eraseCustomer: async (channel, channelUserId) => {
      // While they are locked, nobody can add anything to them. What arrives later finds no conversation.
      const { rows } = await tenant.query<{ id: string }>(
        // Each call is a conversation of its own, and what they have in common is the phone.
        `select id from conversations
         where tenant_id = $1 and channel = $2 and (channel_user_id = $3 or (channel = 'voice' and customer ->> 'phone' = $3))
         order by id for update`,
        channel,
        channelUserId,
      );
      const ids = rows.map(({ id }) => id);
      await keepUsage(tenant, ids);
      const erased: Record<string, number> = {};
      // Deleting the conversation would be enough. One by one, it can be said how many there were.
      for (const table of OF_A_CONVERSATION) {
        const { count } = await tenant.query(`delete from ${table} where tenant_id = $1 and conversation_id = any ($2::text[])`, ids);
        erased[table] = count;
      }
      const { count } = await tenant.query("delete from conversations where tenant_id = $1 and id = any ($2::text[])", ids);
      return { conversations: count, ...erased };
    },
  };
}

const DAY_MS = 24 * 60 * 60_000;
/** Few at a time, so a big cleaning never blocks the conversations of today. */
const BATCH = 500;
/** Ended jobs are only useful for a while, also for tenants that keep everything. */
export const JOB_DAYS = 30;
/** Longer than any window that is counted. */
const COUNTER_DAYS = 2;

/** The month that is counted, and the one before. */
const USAGE_DAYS = 62;

export type Cleaned = Record<"conversations" | "documents" | "jobs", number>;

/** What is too old for this tenant. `run` opens one transaction per batch. */
export async function cleanTenant(run: <T>(work: (tenant: Tenant) => Promise<T>) => Promise<T>): Promise<Cleaned> {
  const { now, days } = await run(async (tenant) => {
    const { rows } = await tenant.query<{ days: number | null }>("select retention_days as days from tenants where tenant_id = $1");
    return { now: tenant.clock.now().getTime(), days: rows[0]?.days ?? null };
  });
  const before = (age: number): string => iso(new Date(now - age * DAY_MS));

  const remove = async (table: string, id: string, condition: string, limit: string): Promise<number> => {
    let total = 0;
    for (;;) {
      const count = await run(async (tenant) => {
        const text = `delete from ${table} where tenant_id = $1 and ${id} in
          (select ${id} from ${table} where tenant_id = $1 and ${condition} < $2::timestamptz limit ${BATCH} for update skip locked)`;
        return (await tenant.query(text, limit)).count;
      });
      total += count;
      if (count < BATCH) return total;
    }
  };

  const jobs = await remove("jobs", "id", "status in ('done', 'dead') and finished_at", before(Math.min(JOB_DAYS, days ?? JOB_DAYS)));
  // As long as the jobs: after that nothing asks whether it was done.
  await remove("done_keys", "key", "at", before(JOB_DAYS));
  // A counter is cleaned when the same visitor comes back, and many never do.
  await remove("rate_counters", "key", "window_start", before(COUNTER_DAYS));
  await remove("erased_usage", "hour", "hour", before(USAGE_DAYS));
  if (days === null) return { conversations: 0, documents: 0, jobs };
  let conversations = 0;
  for (let count = BATCH; count === BATCH; conversations += count) {
    count = await run(async (tenant) => {
      const { rows } = await tenant.query<{ id: string }>(`select id from conversations where tenant_id = $1 and last_message_at < $2::timestamptz limit ${BATCH} for update skip locked`, before(days));
      const ids = rows.map(({ id }) => id);
      // What is kept for longer than this has nothing left to count.
      if (days < USAGE_DAYS) await keepUsage(tenant, ids);
      return (await tenant.query("delete from conversations where tenant_id = $1 and id = any ($2::text[])", ids)).count;
    });
  }
  const documents = await remove("documents", "id", "conversation_id is null and created_at", before(days));
  // A file without any document left has nothing to be kept for.
  await run((tenant) =>
    tenant.query(
      `delete from document_files f where f.tenant_id = $1 and f.created_at < $2::timestamptz
       and not exists (select 1 from documents d where d.tenant_id = $1 and d.file_id = f.id)`,
      before(days),
    ),
  );
  return {
    conversations,
    documents,
    jobs,
  };
}
