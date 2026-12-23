/**
 * What the panel reads. Every number of the home screen and every list behind it come from the same definitions,
 * written here once, so they cannot disagree.
 */
import type { AgentBlueprint, ChannelName, Conversation, Page, PageRequest, Timestamp, TraceStep } from "@ai-agents/contracts";
import { CONVERSATION_COLUMNS, toConversation, type ConversationRow } from "./conversations.ts";
import { iso, nowOf, plainText, readPage, withoutNulls, type Tenant } from "./tenant.ts";

/**
 * - `ai`: resolved by the assistant. It answered, nobody of the team was needed, nothing was left without an answer,
 *   and the person has been quiet for a day or the conversation was closed.
 * - `team`: it was passed to a person, or a person wrote in it.
 * - `open`: everything else: it is going on, or it ended without an answer.
 */
export type Outcome = "ai" | "team" | "open";

/** How long without a new message until a conversation counts as resolved. */
export const QUIET_MS = 24 * 60 * 60_000;

export interface PanelConversation extends Conversation {
  outcome: Outcome;
  /** The beginning of the last message. */
  preview: string;
  takenBy?: string;
  /** Questions in it that nobody could answer and are still open. */
  unanswered: number;
}

export interface ConversationFilter {
  status?: Conversation["status"];
  outcome?: Outcome;
  channel?: ChannelName;
  /** Started on this date or later. */
  since?: Timestamp;
  /** Part of the name, the email, the phone or a message. */
  search?: string;
  /** Only those that wait for somebody of the team to approve something. */
  needsApproval?: boolean;
}

export interface Overview {
  conversations: number;
  resolvedByAi: number;
  passedToPeople: number;
  stillOpen: number;
  unansweredQuestions: number;
  costUsd: number;
}

export interface Day {
  /** `2026-07-20`, in UTC. */
  day: string;
  resolvedByAi: number;
  passedToPeople: number;
  stillOpen: number;
  costUsd: number;
}

export type CostSource = ChannelName | "documents" | "knowledge" | "other";

export interface CostLine {
  day: string;
  /** Absent for what no agent spent: reading documents and indexing knowledge. */
  agentId?: string;
  source: CostSource;
  costUsd: number;
}

export interface UnansweredTopic {
  topic: string;
  /** The latest way it was asked. */
  question: string;
  times: number;
  lastAskedAt: Timestamp;
  /** The latest conversations where it was asked, ten at most. */
  conversationIds: string[];
}

export interface CallSummary {
  callId: string;
  conversationId: string;
  from: string;
  startedAt: Timestamp;
  durationSeconds?: number;
  result?: string;
  summary?: string;
}

export interface AgentVersion {
  version: number;
  createdAt: Timestamp;
  blueprint: AgentBlueprint;
}

/** `c` is the conversation. `quiet` is the parameter with the time before which it counts as quiet. */
const outcomeSql = (quiet: string): string => `case
  when c.handoff_reason is not null or c.status in ('waiting_human', 'human')
    or exists (select 1 from messages m where m.tenant_id = c.tenant_id and m.conversation_id = c.id and m.author = 'staff')
    then 'team'
  when exists (select 1 from messages m where m.tenant_id = c.tenant_id and m.conversation_id = c.id and m.author = 'agent')
    and not exists (select 1 from unanswered_questions q where q.tenant_id = c.tenant_id and q.conversation_id = c.id)
    and (c.status = 'closed' or c.last_message_at < ${quiet}::timestamptz)
    then 'ai'
  else 'open' end`;

const quietBefore = (tenant: Tenant): Timestamp => iso(new Date(tenant.clock.now().getTime() - QUIET_MS));

interface PanelRow extends ConversationRow {
  outcome: Outcome;
  preview: string | null;
  taken_by: string | null;
  unanswered: number;
}

export function panelOf(tenant: Tenant) {
  return {
    async conversations(filter: ConversationFilter, request: PageRequest): Promise<Page<PanelConversation>> {
      const quiet = quietBefore(tenant);
      const search = filter.search?.trim();
      // Written into the text, not a parameter: it is a date that this program made.
      const outcome = outcomeSql(`'${quiet}'`);
      return readPage(tenant, {
        select: `${CONVERSATION_COLUMNS}, taken_by, ${outcome} as outcome,
          (select left(m.text, 160) from messages m where m.tenant_id = c.tenant_id and m.conversation_id = c.id order by m.seq desc limit 1) as preview,
          (select count(*)::int from unanswered_questions q where q.tenant_id = c.tenant_id and q.conversation_id = c.id and q.resolved_at is null) as unanswered`,
        from: "conversations c",
        sortAt: "last_message_at",
        where: [
          ...(filter.status === undefined ? [] : [{ column: "status", is: filter.status }]),
          ...(filter.channel === undefined ? [] : [{ column: "channel", is: filter.channel }]),
          ...(filter.since === undefined ? [] : [{ sql: (param: (value: unknown) => string) => `created_at >= ${param(filter.since)}::timestamptz` }]),
          ...(filter.outcome === undefined ? [] : [{ sql: (param: (value: unknown) => string) => `(${outcome}) = ${param(filter.outcome)}` }]),
          ...(filter.needsApproval === true ? ["pending_approval ->> 'by' = 'staff'", "status <> 'closed'"] : []),
          ...(search === undefined || search === ""
            ? []
            : [
                {
                  sql: (param: (value: unknown) => string) => {
                    const like = param(`%${plainText(search).replace(/[\\%_]/g, "\\$&")}%`);
                    return `(customer ->> 'name' ilike ${like} or customer ->> 'email' ilike ${like} or customer ->> 'phone' ilike ${like}
                      or exists (select 1 from messages m where m.tenant_id = c.tenant_id and m.conversation_id = c.id and m.text ilike ${like}))`;
                  },
                },
              ]),
        ],
        request,
        map: ({ outcome: how, preview, taken_by, unanswered, ...row }: PanelRow): PanelConversation => ({
          ...toConversation(row),
          outcome: how,
          preview: preview ?? "",
          unanswered,
          ...(taken_by === null ? {} : { takenBy: taken_by }),
        }),
      });
    },

    /** Of the conversations that started since then, and of the money spent since then. */
    async overview(since: Timestamp): Promise<Overview> {
      const { rows } = await tenant.query<{ outcome: Outcome; count: number }>(
        `select outcome, count(*)::int as count from (
           select ${outcomeSql("$3")} as outcome from conversations c where c.tenant_id = $1 and c.created_at >= $2::timestamptz
         ) as judged group by outcome`,
        since,
        quietBefore(tenant),
      );
      const of = (outcome: Outcome): number => rows.find((row) => row.outcome === outcome)?.count ?? 0;
      const { rows: asked } = await tenant.query<{ count: number }>(
        "select count(distinct topic)::int as count from unanswered_questions where tenant_id = $1 and resolved_at is null and asked_at >= $2::timestamptz",
        since,
      );
      const { rows: spent } = await tenant.query<{ total: string }>("select coalesce(sum(cost_usd), 0) as total from costs where tenant_id = $1 and at >= $2::timestamptz", since);
      return {
        conversations: of("ai") + of("team") + of("open"),
        resolvedByAi: of("ai"),
        passedToPeople: of("team"),
        stillOpen: of("open"),
        unansweredQuestions: asked[0]?.count ?? 0,
        costUsd: Number(spent[0]?.total ?? 0),
      };
    },

    /** One row per day from `since` to today, also the days with nothing. */
    async daily(since: Timestamp): Promise<Day[]> {
      const { rows } = await tenant.query<{ day: string; ai: number; team: number; open: number; cost: string }>(
        `with days as (
           select to_char(d, 'YYYY-MM-DD') as day
           from generate_series(($2::timestamptz at time zone 'UTC')::date, ($3::timestamptz at time zone 'UTC')::date, interval '1 day') as d
         ), judged as (
           select to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD') as day, ${outcomeSql("$4")} as outcome
           from conversations c where c.tenant_id = $1 and c.created_at >= $2::timestamptz
         ), spent as (
           select to_char(at at time zone 'UTC', 'YYYY-MM-DD') as day, sum(cost_usd) as cost from costs where tenant_id = $1 and at >= $2::timestamptz group by 1
         )
         select days.day,
           count(*) filter (where judged.outcome = 'ai')::int as ai,
           count(*) filter (where judged.outcome = 'team')::int as team,
           count(*) filter (where judged.outcome = 'open')::int as open,
           coalesce(max(spent.cost), 0) as cost
         from days left join judged using (day) left join spent using (day)
         group by days.day order by days.day`,
        since,
        nowOf(tenant),
        quietBefore(tenant),
      );
      return rows.map(({ day, ai, team, open, cost }) => ({ day, resolvedByAi: ai, passedToPeople: team, stillOpen: open, costUsd: Number(cost) }));
    },

    async costs(since: Timestamp): Promise<CostLine[]> {
      const { rows } = await tenant.query<{ day: string; agent_id: string | null; source: CostSource; cost: string }>(
        `select to_char(c.at at time zone 'UTC', 'YYYY-MM-DD') as day,
           coalesce(v.agent_id, case when c.provider = 'agent' then c.model end) as agent_id,
           case
             when v.channel is not null then v.channel
             when c.kind = 'voice' then 'voice'
             when c.kind = 'embedding' then 'knowledge'
             when c.kind = 'model' and c.provider <> 'agent' then 'documents'
             else 'other' end as source,
           sum(c.cost_usd) as cost
         from costs c
         left join history h on h.tenant_id = c.tenant_id and h.key = c.run_id
         left join conversations v on v.tenant_id = h.tenant_id and v.id = h.conversation_id
         where c.tenant_id = $1 and c.at >= $2::timestamptz
         group by 1, 2, 3 order by 1, 2, 3`,
        since,
      );
      return rows.map(({ day, agent_id, source, cost }) => ({ day, source, costUsd: Number(cost), ...(agent_id === null ? {} : { agentId: agent_id }) }));
    },

    /** The same question of the same conversation is kept once while it is open. */
    async noteUnanswered(entry: { conversationId: string; question: string; topic: string }): Promise<void> {
      await tenant.query(
        `insert into unanswered_questions (tenant_id, id, conversation_id, question, topic, asked_at)
         select $1, $2, id, $4, $5, $6::timestamptz from conversations where tenant_id = $1 and id = $3
         on conflict do nothing`,
        tenant.newId("unanswered"),
        entry.conversationId,
        plainText(entry.question),
        plainText(entry.topic),
        nowOf(tenant),
      );
    },

    /** Most asked first. */
    async unanswered(since?: Timestamp): Promise<UnansweredTopic[]> {
      const { rows } = await tenant.query<{ topic: string; question: string; times: number; last_asked_at: Date; conversation_ids: string[] }>(
        `select topic,
           (array_agg(question order by asked_at desc, id desc))[1] as question,
           count(*)::int as times,
           max(asked_at) as last_asked_at,
           (array_agg(conversation_id order by asked_at desc, id desc))[1:10] as conversation_ids
         from unanswered_questions
         where tenant_id = $1 and resolved_at is null and ($2::timestamptz is null or asked_at >= $2::timestamptz)
         group by topic order by times desc, last_asked_at desc, topic limit 200`,
        since ?? null,
      );
      return rows.map(({ topic, question, times, last_asked_at, conversation_ids }) => ({
        topic,
        question,
        times,
        lastAskedAt: iso(last_asked_at),
        conversationIds: conversation_ids,
      }));
    },

    /** Returns how many times it had been asked. */
    async resolveUnanswered(topic: string): Promise<number> {
      const { count } = await tenant.query("update unanswered_questions set resolved_at = $3::timestamptz where tenant_id = $1 and topic = $2 and resolved_at is null", topic, nowOf(tenant));
      return count;
    },

    async setTakenBy(conversationId: string, name: string | null): Promise<void> {
      await tenant.query("update conversations set taken_by = $3 where tenant_id = $1 and id = $2", conversationId, name);
    },

    async takenBy(conversationId: string): Promise<string | null> {
      const { rows } = await tenant.query<{ taken_by: string | null }>("select taken_by from conversations where tenant_id = $1 and id = $2", conversationId);
      return rows[0]?.taken_by ?? null;
    },

    /** What the assistant did in a conversation, step by step. */
    async steps(conversationId: string): Promise<Pick<TraceStep, "runId" | "kind" | "name" | "startedAt" | "ms" | "ok">[]> {
      const { rows } = await tenant.query<{ run_id: string; kind: TraceStep["kind"]; name: string; started_at: Date; ms: number; ok: boolean }>(
        `select run_id, kind, name, started_at, ms, ok from trace_steps where tenant_id = $1 and conversation_id = $2
         order by seq limit 500`,
        conversationId,
      );
      return rows.map(({ run_id, kind, name, started_at, ms, ok }) => ({ runId: run_id, kind, name, startedAt: iso(started_at), ms, ok }));
    },

    calls(request: PageRequest): Promise<Page<CallSummary>> {
      return readPage(tenant, {
        select: "id, conversation_id, from_number, started_at, ending ->> 'durationSeconds' as seconds, report ->> 'result' as result, report ->> 'summary' as summary",
        from: "calls",
        sortAt: "started_at",
        request,
        map: (row: { id: string; conversation_id: string; from_number: string; started_at: Date; seconds: string | null; result: string | null; summary: string | null }): CallSummary =>
          withoutNulls({
            callId: row.id,
            conversationId: row.conversation_id,
            from: row.from_number,
            startedAt: iso(row.started_at),
            durationSeconds: row.seconds === null ? null : Number(row.seconds),
            result: row.result,
            summary: row.summary,
          }),
      });
    },

    /** The latest version of each agent. */
    async agents(): Promise<AgentVersion[]> {
      const { rows } = await tenant.query<{ version: number; created_at: Date; blueprint: AgentBlueprint }>(
        `select v.version, v.created_at, v.blueprint from agents a
         join agent_versions v on v.tenant_id = a.tenant_id and v.agent_id = a.id and v.version = a.latest_version
         where a.tenant_id = $1 order by a.id`,
      );
      return rows.map(({ version, created_at, blueprint }) => ({ version, createdAt: iso(created_at), blueprint }));
    },

    /** Latest first. */
    async versions(agentId: string): Promise<AgentVersion[]> {
      const { rows } = await tenant.query<{ version: number; created_at: Date; blueprint: AgentBlueprint }>(
        "select version, created_at, blueprint from agent_versions where tenant_id = $1 and agent_id = $2 order by version desc limit 200",
        agentId,
      );
      return rows.map(({ version, created_at, blueprint }) => ({ version, createdAt: iso(created_at), blueprint }));
    },
  };
}
