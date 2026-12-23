import {
  AppError,
  type Conversation,
  type Message,
  type ModelMessage,
  type PendingApproval,
  type TenantStore,
} from "@ai-agents/contracts";
import { iso, json, nowOf, plainText, readPage, withoutNulls, type Tenant } from "./tenant.ts";

interface ConversationRow {
  id: string;
  channel: Conversation["channel"];
  agent_id: string;
  agent_version: number;
  customer: Conversation["customer"];
  language: Conversation["language"];
  status: Conversation["status"];
  handoff_reason: NonNullable<Conversation["handoffReason"]> | null;
  pending_approval: PendingApproval | null;
  created_at: Date;
  last_message_at: Date;
}

const COLUMNS =
  "id, channel, agent_id, agent_version, customer, language, status, handoff_reason, pending_approval, created_at, last_message_at";

export const CONVERSATION_COLUMNS = COLUMNS;
export type { ConversationRow };
export const toConversation = (row: ConversationRow): Conversation =>
  withoutNulls({
    id: row.id,
    channel: row.channel,
    agentId: row.agent_id,
    agentVersion: row.agent_version,
    customer: row.customer,
    language: row.language,
    status: row.status,
    handoffReason: row.handoff_reason,
    pendingApproval: row.pending_approval,
    createdAt: iso(row.created_at),
    lastMessageAt: iso(row.last_message_at),
  });

const noConversation = (id: string): AppError => new AppError("not_found", `There is no conversation ${id}`);

/** Expired or not: the engine explains to the customer that it came too late. */
export async function takeApproval(tenant: Tenant, id: string, approvalId: string): Promise<PendingApproval | null> {
  // The lock puts simultaneous takers in line, and the second one no longer finds it.
  const { rows } = await tenant.query<{ approval: PendingApproval }>(
    `with found as (
       select id, pending_approval from conversations
       where tenant_id = $1 and id = $2 and pending_approval ->> 'id' = $3
       for update
     )
     update conversations c set pending_approval = null from found
     where c.tenant_id = $1 and c.id = found.id
     returning found.pending_approval as approval`,
    id,
    approvalId,
  );
  return rows[0]?.approval ?? null;
}

export function conversationsOf(tenant: Tenant): TenantStore["conversations"] {
  const find = async (where: string, ...params: unknown[]): Promise<Conversation | null> => {
    const { rows } = await tenant.query<ConversationRow>(`select ${COLUMNS} from conversations where tenant_id = $1 and ${where}`, ...params);
    return rows[0] === undefined ? null : toConversation(rows[0]);
  };

  return {
    findOpen: (channel, channelUserId) =>
      find("channel = $2 and channel_user_id = $3 and status <> 'closed'", channel, channelUserId),
    get: (id) => find("id = $2", id),

    create: async (input) => {
      const now = nowOf(tenant);
      const { rows } = await tenant.query<ConversationRow>(
        `insert into conversations
           (tenant_id, id, channel, channel_user_id, agent_id, agent_version, customer, language, status,
            handoff_reason, pending_approval, created_at, last_message_at)
         values ($1, $2, $3, $4, $5, $6::int, $7::jsonb, $8, $9, $10, $11::jsonb, $12::timestamptz, $12::timestamptz)
         on conflict (tenant_id, channel, channel_user_id) where status <> 'closed' do nothing
         returning ${COLUMNS}`,
        tenant.newId("conv"),
        input.channel,
        input.customer.channelUserId,
        input.agentId,
        input.agentVersion,
        json(input.customer),
        input.language,
        input.status,
        input.handoffReason ?? null,
        input.pendingApproval === undefined ? null : json(input.pendingApproval),
        now,
      );
      if (rows[0] === undefined) throw new AppError("conflict", "That person already has an open conversation in this channel");
      return toConversation(rows[0]);
    },

    changeStatus: async (id, from, to) => {
      // A closed conversation waits for nothing, and one that goes back to the agent has no reason to be handed off.
      const { rows } = await tenant.query<ConversationRow>(
        `update conversations set
           status = $4,
           pending_approval = case when $4 = 'closed' then null else pending_approval end,
           handoff_reason = case when $4 = 'ai' then null else handoff_reason end
         where tenant_id = $1 and id = $2 and status = $3
         returning ${COLUMNS}`,
        id,
        from,
        to,
      );
      if (rows[0] !== undefined) return toConversation(rows[0]);
      const current = await find("id = $2", id);
      if (current === null) throw noConversation(id);
      throw new AppError("conflict", `The conversation is no longer "${from}": it is "${current.status}"`);
    },

    update: async (id, patch) => {
      const { rows } = await tenant.query<ConversationRow>(
        `update conversations set
           language = coalesce($3, language), customer = coalesce($4::jsonb, customer), handoff_reason = coalesce($5, handoff_reason)
         where tenant_id = $1 and id = $2 and ($4::jsonb is null or $4::jsonb ->> 'channelUserId' = channel_user_id)
         returning ${COLUMNS}`,
        id,
        patch.language ?? null,
        patch.customer === undefined ? null : json(patch.customer),
        patch.handoffReason ?? null,
      );
      if (rows[0] !== undefined) return toConversation(rows[0]);
      if ((await find("id = $2", id)) === null) throw noConversation(id);
      throw new AppError("invalid_input", "The person of a conversation cannot change");
    },

    setApproval: async (id, approval) => {
      const { count } = await tenant.query(
        "update conversations set pending_approval = $3::jsonb where tenant_id = $1 and id = $2",
        id,
        approval === null ? null : json(approval),
      );
      if (count === 0) throw noConversation(id);
    },

    takeApproval: async (id, approvalId) => {
      const taken = await takeApproval(tenant, id, approvalId);
      return taken !== null && Date.parse(taken.expiresAt) > tenant.clock.now().getTime() ? taken : null;
    },

    list: ({ status }, request) =>
      readPage(tenant, {
        select: COLUMNS,
        from: "conversations",
        sortAt: "last_message_at",
        where: status === undefined ? [] : [{ column: "status", is: status }],
        request,
        map: toConversation,
      }),
  };
}

interface MessageRow {
  id: string;
  conversation_id: string;
  author: Message["author"];
  text: string;
  citations: Message["citations"];
  external_id: string | null;
  run_id: string | null;
  created_at: Date;
}

const MESSAGE_COLUMNS = "id, conversation_id, author, text, citations, external_id, run_id, created_at";

const toMessage = (row: MessageRow): Message =>
  withoutNulls({
    id: row.id,
    conversationId: row.conversation_id,
    author: row.author,
    text: row.text,
    citations: row.citations,
    externalId: row.external_id,
    runId: row.run_id,
    createdAt: iso(row.created_at),
  });

export function messagesOf(tenant: Tenant): TenantStore["messages"] {
  return {
    add: async (input) => {
      const now = nowOf(tenant);
      // The lock keeps the messages of a conversation in the order in which they are saved.
      const { rows: conversations } = await tenant.query<{ channel: string }>(
        "select channel from conversations where tenant_id = $1 and id = $2 for no key update",
        input.conversationId,
      );
      const channel = conversations[0]?.channel;
      if (channel === undefined) throw noConversation(input.conversationId);

      const { rows: created } = await tenant.query<MessageRow>(
        `insert into messages (tenant_id, id, conversation_id, channel, author, text, citations, external_id, run_id, created_at)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::timestamptz)
         on conflict (tenant_id, channel, external_id) do nothing
         returning ${MESSAGE_COLUMNS}`,
        tenant.newId("msg"),
        input.conversationId,
        channel,
        input.author,
        plainText(input.text),
        json(input.citations),
        input.externalId ?? null,
        input.runId ?? null,
        now,
      );
      if (created[0] !== undefined) {
        await tenant.query(
          "update conversations set last_message_at = greatest(last_message_at, $3::timestamptz) where tenant_id = $1 and id = $2",
          input.conversationId,
          now,
        );
        return { message: toMessage(created[0]), created: true };
      }

      const { rows: existing } = await tenant.query<MessageRow>(
        `select ${MESSAGE_COLUMNS} from messages where tenant_id = $1 and channel = $2 and external_id = $3`,
        channel,
        input.externalId,
      );
      if (existing[0] === undefined) throw new AppError("unavailable", "The message was deleted while it arrived again");
      return { message: toMessage(existing[0]), created: false };
    },

    recent: async (conversationId, limit) => {
      const { rows } = await tenant.query<MessageRow>(
        `select ${MESSAGE_COLUMNS} from messages where tenant_id = $1 and conversation_id = $2 order by seq desc limit $3::int`,
        conversationId,
        limit,
      );
      return rows.reverse().map(toMessage);
    },
  };
}

export function historyOf(tenant: Tenant): TenantStore["history"] {
  return {
    append: async (conversationId, key, messages) => {
      const { count } = await tenant.query(
        `insert into history (tenant_id, conversation_id, key, messages, created_at) values ($1, $2, $3, $4::jsonb, $5::timestamptz)
         on conflict (tenant_id, conversation_id, key) do nothing`,
        conversationId,
        key,
        json(messages),
        nowOf(tenant),
      );
      return { created: count > 0 };
    },
    get: async (conversationId, key) => {
      const { rows } = await tenant.query<{ messages: ModelMessage[] }>(
        "select messages from history where tenant_id = $1 and conversation_id = $2 and key = $3",
        conversationId,
        key,
      );
      return rows[0]?.messages ?? null;
    },
    recent: async (conversationId, entries) => {
      const { rows } = await tenant.query<{ messages: ModelMessage[] }>(
        "select messages from history where tenant_id = $1 and conversation_id = $2 order by seq desc limit $3::int",
        conversationId,
        entries,
      );
      return rows.reverse().flatMap(({ messages }) => messages);
    },
  };
}
