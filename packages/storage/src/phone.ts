/** What the phone of a business counts and remembers, besides each call: `calls.ts`. */
import type { CallReport, Timestamp } from "@ai-agents/contracts";
import { iso, nowOf, withoutNulls, type Tenant } from "./tenant.ts";

export interface PhoneUsage {
  calls: number;
  seconds: number;
  /** What the platform said that they cost. `priced` are the seconds of the calls that it said it of. */
  costUsd: number;
  pricedSeconds: number;
}

export interface EndedCall {
  callId: string;
  conversationId: string;
  from: string;
  startedAt: Timestamp;
  seconds: number;
  report?: CallReport;
}

export type TextKind = "missed_call" | "reminder" | "review";
export type TextStatus = "sending" | "sent" | "unknown" | "refused";

export interface CustomerText {
  id: string;
  conversationId: string;
  /** A hash of the phone. */
  contact: string;
  kind: TextKind;
}

export function phoneOf(tenant: Tenant) {
  return {
    /** Of the calls that started since `from` and before `to`, and already ended. Also of the ones that were erased. */
    async usage(from: Timestamp, to: Timestamp): Promise<PhoneUsage> {
      const { rows } = await tenant.query<{ calls: number; seconds: number; cost: number; priced: number }>(
        `select coalesce(sum(calls), 0)::int as calls, coalesce(sum(seconds), 0)::float8 as seconds, coalesce(sum(cost), 0)::float8 as cost, coalesce(sum(priced), 0)::float8 as priced
         from (
           select count(*) as calls,
                  sum((ending ->> 'durationSeconds')::numeric)::float8 as seconds,
                  sum((ending ->> 'costUsd')::numeric)::float8 as cost,
                  sum((ending ->> 'durationSeconds')::numeric) filter (where ending ? 'costUsd')::float8 as priced
           from calls where tenant_id = $1 and started_at >= $2::timestamptz and started_at < $3::timestamptz and ending is not null
           union all
           select sum(calls), sum(seconds), sum(cost_usd), sum(priced_seconds)
           from erased_usage where tenant_id = $1 and hour >= $2::timestamptz and hour < $3::timestamptz
         ) as both_of_them`,
        from,
        to,
      );
      const { calls = 0, seconds = 0, cost = 0, priced = 0 } = rows[0] ?? {};
      return { calls, seconds, costUsd: cost, pricedSeconds: priced };
    },

    /** The calls that are going on, and how long they have been. One that began before `since` lost its end: it does not count. */
    async running(since: Timestamp): Promise<{ calls: number; seconds: number }> {
      const { rows } = await tenant.query<{ calls: number; seconds: number }>(
        `select count(*)::int as calls, coalesce(sum(greatest(0, extract(epoch from $3::timestamptz - started_at))), 0)::float8 as seconds
         from calls where tenant_id = $1 and started_at >= $2::timestamptz and ending is null`,
        since,
        nowOf(tenant),
      );
      return rows[0] ?? { calls: 0, seconds: 0 };
    },

    /** Oldest first. */
    async between(from: Timestamp, to: Timestamp): Promise<EndedCall[]> {
      const { rows } = await tenant.query<{ id: string; conversation_id: string; from_number: string; started_at: Date; seconds: number; report: CallReport | null }>(
        `select id, conversation_id, from_number, started_at, coalesce((ending ->> 'durationSeconds')::numeric, 0)::float8 as seconds, report
         from calls where tenant_id = $1 and started_at >= $2::timestamptz and started_at < $3::timestamptz and ending is not null
         order by started_at, id`,
        from,
        to,
      );
      return rows.map(({ id, conversation_id, from_number, started_at, seconds, report }) =>
        withoutNulls({ callId: id, conversationId: conversation_id, from: from_number, startedAt: iso(started_at), seconds, report }),
      );
    },

    /**
     * Says that the team is about to be told what a call was. `same`: they already were. `again`: they were told
     * something else before, so this is a correction.
     */
    async tell(callId: string, hash: string): Promise<"first" | "again" | "same"> {
      const { rows } = await tenant.query<{ told: string | null }>("select told from calls where tenant_id = $1 and id = $2 for update", callId);
      const before = rows[0]?.told ?? null;
      if (rows[0] === undefined || before === hash) return "same";
      await tenant.query("update calls set told = $3 where tenant_id = $1 and id = $2", callId, hash);
      return before === null ? "first" : "again";
    },

    /** The jobs that failed for good with that error wait again: what they needed is back. How many they were. */
    async wakeUp(types: readonly string[], error: string): Promise<number> {
      const { count } = await tenant.query(
        `update jobs set status = 'queued', attempt = 0, run_at = $4::timestamptz, finished_at = null
         where tenant_id = $1 and type = any ($2::text[]) and status = 'dead' and strpos(last_error, $3) > 0`,
        types,
        error,
        nowOf(tenant),
      );
      return count;
    },

    /** Whoever asks first in that month gets true, and nobody else. */
    async isFirstOf(month: string, thing: "warned" | "reached"): Promise<boolean> {
      const column = thing === "warned" ? "warned_for" : "reached_for";
      const { count } = await tenant.query(
        `insert into phone_lines (tenant_id, ${column}) values ($1, $2)
         on conflict (tenant_id) do update set ${column} = excluded.${column} where phone_lines.${column} is distinct from excluded.${column}`,
        month,
      );
      return count > 0;
    },
    /** Where the calls go, when it is not to the assistant. */
    async passesTo(): Promise<string | null> {
      const { rows } = await tenant.query<{ passes_to: string | null }>("select passes_to from phone_lines where tenant_id = $1");
      return rows[0]?.passes_to ?? null;
    },
    async setPassesTo(phone: string | null): Promise<void> {
      await tenant.query("insert into phone_lines (tenant_id, passes_to) values ($1, $2) on conflict (tenant_id) do update set passes_to = excluded.passes_to", phone);
    },

    /** They said yes, in that call, to texts about this visit. */
    async agreeToTexts(visit: string, conversationId: string): Promise<void> {
      await tenant.query(
        `insert into visit_texts (tenant_id, visit, conversation_id, at) values ($1, $2, $3, $4::timestamptz)
         on conflict (tenant_id, visit) do update set conversation_id = excluded.conversation_id, at = excluded.at`,
        visit,
        conversationId,
        nowOf(tenant),
      );
    },
    /** The call in which they agreed. */
    async agreedToTexts(visit: string): Promise<string | null> {
      const { rows } = await tenant.query<{ conversation_id: string }>("select conversation_id from visit_texts where tenant_id = $1 and visit = $2", visit);
      return rows[0]?.conversation_id ?? null;
    },

    /**
     * Says that a text is about to leave. False when it already was, or when that person asked for no more. Two workers
     * that get here at once: only one sends it.
     */
    async startText({ id, conversationId, contact, kind }: CustomerText): Promise<boolean> {
      const { count } = await tenant.query(
        `insert into customer_texts (tenant_id, id, conversation_id, contact, kind, status, at)
         select $1, $2, $3, $4, $5, 'sending', $6::timestamptz
         where not exists (select 1 from text_opt_outs where tenant_id = $1 and contact = $4)
         on conflict (tenant_id, id) do nothing`,
        id,
        conversationId,
        contact,
        kind,
        nowOf(tenant),
      );
      return count > 0;
    },

    async endText(id: string, status: Exclude<TextStatus, "sending">, externalId?: string): Promise<void> {
      await tenant.query("update customer_texts set status = $3, external_id = $4 where tenant_id = $1 and id = $2", id, status, externalId ?? null);
    },

    /** It did not leave, and it can be tried again. */
    async forgetText(id: string): Promise<void> {
      await tenant.query("delete from customer_texts where tenant_id = $1 and id = $2 and status = 'sending'", id);
    },

    /** The last one of that kind that this person got, or that may have reached them. */
    async lastText(contact: string, kind: TextKind): Promise<Timestamp | null> {
      const { rows } = await tenant.query<{ at: Date }>(
        "select at from customer_texts where tenant_id = $1 and contact = $2 and kind = $3 and status <> 'refused' order by at desc limit 1",
        contact,
        kind,
      );
      return rows[0] === undefined ? null : iso(rows[0].at);
    },

    async stopTexts(contact: string): Promise<void> {
      await tenant.query("insert into text_opt_outs (tenant_id, contact, at) values ($1, $2, $3::timestamptz) on conflict (tenant_id, contact) do nothing", contact, nowOf(tenant));
    },
    async allowTexts(contact: string): Promise<void> {
      await tenant.query("delete from text_opt_outs where tenant_id = $1 and contact = $2", contact);
    },
    async wantsNoTexts(contact: string): Promise<boolean> {
      return (await tenant.query("select 1 from text_opt_outs where tenant_id = $1 and contact = $2", contact)).rows.length > 0;
    },
  };
}
