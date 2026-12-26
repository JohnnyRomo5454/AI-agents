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
    /** Of the calls that started since `from` and before `to`, and already ended. */
    async usage(from: Timestamp, to: Timestamp): Promise<PhoneUsage> {
      const { rows } = await tenant.query<{ calls: number; seconds: number; cost: number; priced: number }>(
        `select count(*)::int as calls,
                coalesce(sum((ending ->> 'durationSeconds')::numeric), 0)::float8 as seconds,
                coalesce(sum((ending ->> 'costUsd')::numeric), 0)::float8 as cost,
                coalesce(sum((ending ->> 'durationSeconds')::numeric) filter (where ending ? 'costUsd'), 0)::float8 as priced
         from calls where tenant_id = $1 and started_at >= $2::timestamptz and started_at < $3::timestamptz and ending is not null`,
        from,
        to,
      );
      const { calls = 0, seconds = 0, cost = 0, priced = 0 } = rows[0] ?? {};
      return { calls, seconds, costUsd: cost, pricedSeconds: priced };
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
