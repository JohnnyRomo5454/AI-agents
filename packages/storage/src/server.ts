/**
 * What only the server needs, inside the same transaction as the rest: taking messages to answer them, what goes
 * out, the live events of the web, the credentials and the limits.
 */
import {
  AppError,
  type ActionOutcome,
  type AttachmentKind,
  type ChannelName,
  type Conversation,
  type Message,
  type NumberedCitation,
  type Timestamp,
} from "@ai-agents/contracts";
import { CONVERSATION_COLUMNS, toConversation, type ConversationRow } from "./conversations.ts";
import { panelOf } from "./panel.ts";
import { phoneOf } from "./phone.ts";
import { iso, json, nowOf, plainText, withoutNulls, type Tenant } from "./tenant.ts";

export interface StoredMessage extends Message {
  /** When the person wrote it, which can be long before it arrived. */
  sentAt?: Timestamp;
  /** For a button: when its question went out. */
  askedAt?: Timestamp;
  /** Something that nobody has read. Once it is read, what it says is in `text`. */
  attachment?: AttachmentKind;
  /** Where the channel keeps it, while it can still be read. */
  mediaId?: string;
}

export interface NewMessage {
  conversationId: string;
  author: Message["author"];
  text: string;
  citations?: NumberedCitation[];
  externalId?: string;
  runId?: string;
  sentAt?: Timestamp;
  askedAt?: Timestamp;
  attachment?: AttachmentKind;
  mediaId?: string;
}

export type DeliveryStatus = "pending" | "sending" | "sent" | "held" | "unknown" | "cancelled";

export interface Delivery {
  id: string;
  conversationId: string;
  messageId: string;
  part: number;
  text: string;
  options: string[];
  status: DeliveryStatus;
  externalId?: string;
  /** Why it was not sent. */
  reason?: string;
}

export interface LiveEvent {
  seq: number;
  type: string;
  data: unknown;
}

export interface WidgetKey {
  id: string;
  agentId: string;
  allowedOrigins: string[];
}

export interface ChannelConnection {
  id: string;
  channel: "whatsapp" | "telegram";
  agentId: string;
  config: Record<string, string>;
  secrets: string;
}

export type Role = "owner" | "agent" | "viewer";

export interface PanelUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  passwordHash: string;
}

export interface PanelSession {
  user: PanelUser;
  csrfToken: string;
}

export interface ApiKey {
  id: string;
  name: string;
  keyHash: string;
  scopes: string[];
  createdAt: Timestamp;
  revokedAt?: Timestamp;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  author: Message["author"];
  text: string;
  citations: NumberedCitation[];
  external_id: string | null;
  run_id: string | null;
  created_at: Date;
  sent_at: Date | null;
  asked_at: Date | null;
  attachment: AttachmentKind | null;
  media_id: string | null;
}

/** What was read takes the place of the attachment. */
const MESSAGE = `id, conversation_id, author, coalesce(reading, text) as text, citations, external_id, run_id, created_at, sent_at, asked_at,
  case when reading is null then attachment end as attachment, media_id`;

const toStored = (row: MessageRow): StoredMessage =>
  withoutNulls({
    id: row.id,
    conversationId: row.conversation_id,
    author: row.author,
    text: row.text,
    citations: row.citations,
    externalId: row.external_id,
    runId: row.run_id,
    createdAt: iso(row.created_at),
    sentAt: row.sent_at === null ? null : iso(row.sent_at),
    askedAt: row.asked_at === null ? null : iso(row.asked_at),
    attachment: row.attachment,
    mediaId: row.media_id,
  });

interface DeliveryRow {
  id: string;
  conversation_id: string;
  message_id: string;
  part: number;
  text: string;
  options: string[];
  status: DeliveryStatus;
  external_id: string | null;
  reason: string | null;
}

const toDelivery = (row: DeliveryRow): Delivery =>
  withoutNulls({
    id: row.id,
    conversationId: row.conversation_id,
    messageId: row.message_id,
    part: row.part,
    text: row.text,
    options: row.options,
    status: row.status,
    externalId: row.external_id,
    reason: row.reason,
  });

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  password_hash: string;
}

const toUser = ({ password_hash, ...row }: UserRow): PanelUser => ({ ...row, passwordHash: password_hash });

interface ApiKeyRow {
  id: string;
  name: string;
  key_hash: string;
  scopes: string[];
  created_at: Date;
  revoked_at: Date | null;
}

const toApiKey = (row: ApiKeyRow): ApiKey => ({
  id: row.id,
  name: row.name,
  keyHash: row.key_hash,
  scopes: row.scopes,
  createdAt: iso(row.created_at),
  ...(row.revoked_at === null ? {} : { revokedAt: iso(row.revoked_at) }),
});

export function serverOf(tenant: Tenant) {
  const inbox = {
    /** Results already committed by the engine, including a previous attempt of this run. */
    async actionsOfRun(conversationId: string, runId: string) {
      const { rows } = await tenant.query<{ key: string; tool: string; input: unknown; outcome: ActionOutcome }>(
        `select key, tool, input, outcome from actions where tenant_id = $1 and conversation_id = $2
         and run_id = $3 and outcome is not null order by seq`,
        conversationId,
        runId,
      );
      return rows;
    },

    /** The conversation that already has this delivery. */
    async conversationWith(channel: ChannelName, externalId: string): Promise<string | null> {
      const { rows } = await tenant.query<{ conversation_id: string }>(
        "select conversation_id from messages where tenant_id = $1 and channel = $2 and external_id = $3",
        channel,
        externalId,
      );
      return rows[0]?.conversation_id ?? null;
    },

    /**
     * Holds the conversation until the transaction ends: who answers, who takes it over and what is sent wait for
     * each other.
     */
    async lock(conversationId: string): Promise<Conversation | null> {
      const { rows } = await tenant.query<ConversationRow>(
        `select ${CONVERSATION_COLUMNS} from conversations where tenant_id = $1 and id = $2 for no key update`,
        conversationId,
      );
      return rows[0] === undefined ? null : toConversation(rows[0]);
    },

    /** `created: false` when the externalId already exists: nothing changes. */
    async add(input: NewMessage, channel: ChannelName): Promise<{ id: string; created: boolean }> {
      const now = nowOf(tenant);
      const { rows } = await tenant.query<{ id: string }>(
        `insert into messages (tenant_id, id, conversation_id, channel, author, text, citations, external_id, run_id, created_at, sent_at, attachment, asked_at, media_id)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::timestamptz, $11::timestamptz, $12, $13::timestamptz, $14)
         on conflict (tenant_id, channel, external_id) do nothing
         returning id`,
        tenant.newId("msg"),
        input.conversationId,
        channel,
        input.author,
        plainText(input.text),
        json(input.citations ?? []),
        input.externalId ?? null,
        input.runId ?? null,
        now,
        input.sentAt ?? null,
        input.attachment ?? null,
        input.askedAt ?? null,
        input.mediaId ?? null,
      );
      if (rows[0] !== undefined) {
        await tenant.query(
          "update conversations set last_message_at = greatest(last_message_at, $3::timestamptz) where tenant_id = $1 and id = $2",
          input.conversationId,
          now,
        );
        return { id: rows[0].id, created: true };
      }
      const { rows: existing } = await tenant.query<{ id: string }>(
        "select id from messages where tenant_id = $1 and channel = $2 and external_id = $3",
        channel,
        input.externalId,
      );
      if (existing[0] === undefined) throw new AppError("unavailable", "The message was deleted while it arrived again");
      return { id: existing[0].id, created: false };
    },

    async message(id: string): Promise<StoredMessage | null> {
      const { rows } = await tenant.query<MessageRow>(`select ${MESSAGE} from messages where tenant_id = $1 and id = $2`, id);
      return rows[0] === undefined ? null : toStored(rows[0]);
    },

    /** The latest ones, oldest first. */
    async messages(conversationId: string, limit: number): Promise<StoredMessage[]> {
      const { rows } = await tenant.query<MessageRow>(
        `select ${MESSAGE} from messages where tenant_id = $1 and conversation_id = $2 order by seq desc limit $3::int`,
        conversationId,
        limit,
      );
      return rows.reverse().map(toStored);
    },

    /** Customer messages that no run took yet, in the order in which they were written. */
    async unclaimed(conversationId: string): Promise<StoredMessage[]> {
      const { rows } = await tenant.query<MessageRow>(
        `select ${MESSAGE} from messages where tenant_id = $1 and conversation_id = $2 and author = 'customer' and run_id is null
         order by coalesce(sent_at, created_at), seq`,
        conversationId,
      );
      return rows.map(toStored);
    },

    /** The ones of a run that took them and did not finish: its retry answers the same ones. */
    async unfinished(conversationId: string): Promise<StoredMessage[]> {
      const { rows } = await tenant.query<MessageRow>(
        `select ${MESSAGE} from messages m where tenant_id = $1 and conversation_id = $2 and author = 'customer' and run_id is not null
           and not exists (select 1 from history h where h.tenant_id = m.tenant_id and h.conversation_id = m.conversation_id and h.key = m.run_id)
         order by coalesce(sent_at, created_at), seq`,
        conversationId,
      );
      return rows.map(toStored);
    },

    /** What an attachment says, or null when it could not be read. Either way it is not asked for again. */
    async setReading(id: string, reading: string | null): Promise<void> {
      await tenant.query("update messages set reading = $3, media_id = null where tenant_id = $1 and id = $2", id, reading === null ? null : plainText(reading));
    },

    async claim(ids: readonly string[], runId: string): Promise<void> {
      await tenant.query("update messages set run_id = $3 where tenant_id = $1 and id = any ($2::text[])", ids, runId);
    },

    /** The next answers follow this version of the agent. */
    async useAgentVersion(conversationId: string, version: number): Promise<void> {
      await tenant.query("update conversations set agent_version = $3::int where tenant_id = $1 and id = $2", conversationId, version);
    },

    async release(runId: string): Promise<void> {
      await tenant.query("update messages set run_id = null where tenant_id = $1 and run_id = $2 and author = 'customer'", runId);
    },

    /** When the last message of the customer arrived. */
    async lastFromCustomer(conversationId: string): Promise<Timestamp | null> {
      const { rows } = await tenant.query<{ at: Date | null }>(
        "select max(coalesce(sent_at, created_at)) as at from messages where tenant_id = $1 and conversation_id = $2 and author = 'customer'",
        conversationId,
      );
      const at = rows[0]?.at;
      return at === undefined || at === null ? null : iso(at);
    },

    async setHandoffAt(conversationId: string, at: Timestamp | null): Promise<void> {
      await tenant.query("update conversations set handoff_at = $3::timestamptz where tenant_id = $1 and id = $2", conversationId, at);
    },

    async handoffAt(conversationId: string): Promise<Timestamp | null> {
      const { rows } = await tenant.query<{ at: Date | null }>("select handoff_at as at from conversations where tenant_id = $1 and id = $2", conversationId);
      const at = rows[0]?.at;
      return at === undefined || at === null ? null : iso(at);
    },
  };

  const deliveries = {
    async add(delivery: Omit<Delivery, "status">): Promise<void> {
      const now = nowOf(tenant);
      await tenant.query(
        `insert into deliveries (tenant_id, id, conversation_id, message_id, part, text, options, created_at, updated_at)
         values ($1, $2, $3, $4, $5::int, $6, $7::jsonb, $8::timestamptz, $8::timestamptz)
         on conflict (tenant_id, id) do nothing`,
        delivery.id,
        delivery.conversationId,
        delivery.messageId,
        delivery.part,
        plainText(delivery.text),
        json(delivery.options),
        now,
      );
    },

    async of(conversationId: string, messageId: string): Promise<Delivery[]> {
      const { rows } = await tenant.query<DeliveryRow>(
        `select id, conversation_id, message_id, part, text, options, status, external_id, reason from deliveries
         where tenant_id = $1 and conversation_id = $2 and message_id = $3 order by part`,
        conversationId,
        messageId,
      );
      return rows.map(toDelivery);
    },

    async set(id: string, status: DeliveryStatus, detail: { externalId?: string; reason?: string } = {}): Promise<void> {
      await tenant.query(
        `update deliveries set status = $3, external_id = coalesce($4, external_id), reason = $5, updated_at = $6::timestamptz
         where tenant_id = $1 and id = $2`,
        id,
        status,
        detail.externalId ?? null,
        detail.reason ?? null,
        nowOf(tenant),
      );
    },

    /** The last question with buttons. They go on the last part, after all the details. */
    async lastQuestion(conversationId: string): Promise<{ runId: string; sentAt?: Timestamp } | null> {
      const { rows } = await tenant.query<{ run_id: string; status: DeliveryStatus; updated_at: Date }>(
        `select m.run_id, d.status, d.updated_at from messages m
         join deliveries d on d.tenant_id = m.tenant_id and d.message_id = m.id
         where m.tenant_id = $1 and m.conversation_id = $2 and m.author = 'agent'
           and m.run_id is not null and d.options <> '[]'::jsonb
         order by m.seq desc limit 1`,
        conversationId,
      );
      const question = rows[0];
      return question === undefined ? null : { runId: question.run_id, ...(question.status === "sent" ? { sentAt: iso(question.updated_at) } : {}) };
    },

    /** The buttons that went with each message, if any. */
    async optionsOf(messageIds: readonly string[]): Promise<Map<string, string[]>> {
      const { rows } = await tenant.query<{ message_id: string; options: string[] }>(
        "select message_id, options from deliveries where tenant_id = $1 and message_id = any ($2::text[]) and options <> '[]'::jsonb",
        messageIds,
      );
      return new Map(rows.map(({ message_id, options }) => [message_id, options]));
    },

    /** The ones that did not leave, for the people of the business to see why. */
    async unsent(conversationId: string): Promise<Delivery[]> {
      const { rows } = await tenant.query<DeliveryRow>(
        `select id, conversation_id, message_id, part, text, options, status, external_id, reason from deliveries
         where tenant_id = $1 and conversation_id = $2 and status <> 'sent' order by created_at, message_id, part`,
        conversationId,
      );
      return rows.map(toDelivery);
    },

    /** What the agent wrote and did not leave yet, when a person takes over. */
    async cancelOfAgent(conversationId: string): Promise<number> {
      const { count } = await tenant.query(
        `update deliveries d set status = 'cancelled', reason = 'A person took over', updated_at = $3::timestamptz
         from messages m
         where d.tenant_id = $1 and d.conversation_id = $2 and d.status = 'pending'
           and m.tenant_id = $1 and m.id = d.message_id and m.author = 'agent'`,
        conversationId,
        nowOf(tenant),
      );
      return count;
    },
  };

  const events = {
    /** Hold the lock of the conversation first: the order of the numbers is then the order in which they are seen. */
    async add(conversationId: string, type: string, data: unknown, { runId, key }: { runId?: string; key?: string } = {}): Promise<void> {
      await tenant.query(
        `insert into conversation_events (tenant_id, conversation_id, type, data, run_id, key, created_at)
         values ($1, $2, $3, $4::jsonb, $5, $6, $7::timestamptz)
         on conflict (tenant_id, key) do nothing`,
        conversationId,
        type,
        json(data),
        runId ?? null,
        key ?? null,
        nowOf(tenant),
      );
    },

    /** Of every conversation of one visitor, after the last number they received. */
    async after(channelUserId: string, agentId: string, seq: number, limit: number): Promise<LiveEvent[]> {
      const { rows } = await tenant.query<{ seq: string; type: string; data: unknown }>(
        `select e.seq, e.type, e.data from conversation_events e
         join conversations c on c.tenant_id = e.tenant_id and c.id = e.conversation_id
         where e.tenant_id = $1 and c.channel = 'web' and c.channel_user_id = $2 and c.agent_id = $3 and e.seq > $4::bigint
         order by e.seq limit $5::int`,
        channelUserId,
        agentId,
        seq,
        limit,
      );
      return rows.map((row) => ({ seq: Number(row.seq), type: row.type, data: row.data }));
    },

    /** The same for many visitors at once, so a thousand open chats are one question and not a thousand. In their order. */
    async afterEach(visitors: readonly { channelUserId: string; agentId: string; after: number }[], limit: number): Promise<LiveEvent[][]> {
      const news: LiveEvent[][] = visitors.map(() => []);
      if (visitors.length === 0) return news;
      const { rows } = await tenant.query<{ place: number; seq: string; type: string; data: unknown }>(
        `select v.place, e.seq, e.type, e.data
         from jsonb_to_recordset($2::jsonb) as v (place int, visitor text, agent text, after bigint)
         cross join lateral (
           select e.seq, e.type, e.data from conversation_events e
           join conversations c on c.tenant_id = e.tenant_id and c.id = e.conversation_id
           where e.tenant_id = $1 and c.channel = 'web' and c.channel_user_id = v.visitor and c.agent_id = v.agent and e.seq > v.after
           order by e.seq limit $3::int
         ) e
         order by v.place, e.seq`,
        json(visitors.map(({ channelUserId, agentId, after }, place) => ({ place, visitor: channelUserId, agent: agentId, after }))),
        limit,
      );
      for (const { place, seq, type, data } of rows) news[place]?.push({ seq: Number(seq), type, data });
      return news;
    },

    /** Where to go on from after reading the messages: before the pieces of an answer that is still being written. */
    async cursor(channelUserId: string, agentId: string): Promise<number> {
      const { rows } = await tenant.query<{ cursor: string | null }>(
        `select coalesce(min(e.seq) filter (where e.type = 'delta') - 1, max(e.seq)) as cursor from conversation_events e
         join conversations c on c.tenant_id = e.tenant_id and c.id = e.conversation_id
         where e.tenant_id = $1 and c.channel = 'web' and c.channel_user_id = $2 and c.agent_id = $3`,
        channelUserId,
        agentId,
      );
      return Number(rows[0]?.cursor ?? 0);
    },

    /** The live pieces of a run are replaced by its final message. */
    async removeLive(conversationId: string, runId: string): Promise<void> {
      await tenant.query(
        "delete from conversation_events where tenant_id = $1 and conversation_id = $2 and run_id = $3 and type = 'delta'",
        conversationId,
        runId,
      );
    },
  };

  const widgetKeys = {
    async save(key: WidgetKey): Promise<void> {
      await tenant.query(
        `insert into widget_keys (tenant_id, id, agent_id, allowed_origins, created_at) values ($1, $2, $3, $4::jsonb, $5::timestamptz)
         on conflict (tenant_id, id) do update set agent_id = excluded.agent_id, allowed_origins = excluded.allowed_origins`,
        key.id,
        key.agentId,
        json(key.allowedOrigins),
        nowOf(tenant),
      );
    },
    async get(id: string): Promise<WidgetKey | null> {
      const { rows } = await tenant.query<{ id: string; agent_id: string; allowed_origins: string[] }>(
        "select id, agent_id, allowed_origins from widget_keys where tenant_id = $1 and id = $2",
        id,
      );
      const row = rows[0];
      return row === undefined ? null : { id: row.id, agentId: row.agent_id, allowedOrigins: row.allowed_origins };
    },
    async list(): Promise<WidgetKey[]> {
      const { rows } = await tenant.query<{ id: string; agent_id: string; allowed_origins: string[] }>(
        "select id, agent_id, allowed_origins from widget_keys where tenant_id = $1 order by created_at, id",
      );
      return rows.map((row) => ({ id: row.id, agentId: row.agent_id, allowedOrigins: row.allowed_origins }));
    },
    async remove(id: string): Promise<boolean> {
      const { count } = await tenant.query("delete from widget_keys where tenant_id = $1 and id = $2", id);
      return count > 0;
    },
  };

  const connections = {
    async save(connection: ChannelConnection): Promise<void> {
      await tenant.query(
        `insert into channel_connections (tenant_id, id, channel, agent_id, config, secrets, created_at)
         values ($1, $2, $3, $4, $5::jsonb, $6, $7::timestamptz)
         on conflict (tenant_id, id) do update set agent_id = excluded.agent_id, config = excluded.config, secrets = excluded.secrets`,
        connection.id,
        connection.channel,
        connection.agentId,
        json(connection.config),
        connection.secrets,
        nowOf(tenant),
      );
    },
    async get(id: string): Promise<ChannelConnection | null> {
      const { rows } = await tenant.query<{ id: string; channel: ChannelConnection["channel"]; agent_id: string; config: Record<string, string>; secrets: string }>(
        "select id, channel, agent_id, config, secrets from channel_connections where tenant_id = $1 and id = $2",
        id,
      );
      const row = rows[0];
      return row === undefined ? null : { id: row.id, channel: row.channel, agentId: row.agent_id, config: row.config, secrets: row.secrets };
    },
    /** Without the secrets: whoever lists them has no use for them. */
    async list(): Promise<Omit<ChannelConnection, "secrets">[]> {
      const { rows } = await tenant.query<{ id: string; channel: ChannelConnection["channel"]; agent_id: string; config: Record<string, string> }>(
        "select id, channel, agent_id, config from channel_connections where tenant_id = $1 order by created_at, id",
      );
      return rows.map((row) => ({ id: row.id, channel: row.channel, agentId: row.agent_id, config: row.config }));
    },
    async remove(id: string): Promise<boolean> {
      const { count } = await tenant.query("delete from channel_connections where tenant_id = $1 and id = $2", id);
      return count > 0;
    },
  };

  /** The connection that a conversation came through, to answer by the same one. */
  const routes = {
    async set(conversationId: string, connectionId: string): Promise<void> {
      await tenant.query("update conversations set connection_id = $3 where tenant_id = $1 and id = $2", conversationId, connectionId);
    },
    async get(conversationId: string): Promise<string | null> {
      const { rows } = await tenant.query<{ connection_id: string | null }>("select connection_id from conversations where tenant_id = $1 and id = $2", conversationId);
      return rows[0]?.connection_id ?? null;
    },
  };

  const users = {
    async save(user: PanelUser): Promise<void> {
      await tenant.query(
        `insert into panel_users (tenant_id, id, email, name, role, password_hash, created_at) values ($1, $2, $3, $4, $5, $6, $7::timestamptz)
         on conflict (tenant_id, id) do update set email = excluded.email, name = excluded.name, role = excluded.role, password_hash = excluded.password_hash`,
        user.id,
        user.email.toLowerCase(),
        user.name,
        user.role,
        user.passwordHash,
        nowOf(tenant),
      );
    },
    async byEmail(email: string): Promise<PanelUser | null> {
      const { rows } = await tenant.query<UserRow>(
        "select id, email, name, role, password_hash from panel_users where tenant_id = $1 and email = $2",
        email.toLowerCase(),
      );
      return rows[0] === undefined ? null : toUser(rows[0]);
    },
    async list(): Promise<PanelUser[]> {
      const { rows } = await tenant.query<UserRow>("select id, email, name, role, password_hash from panel_users where tenant_id = $1 order by created_at, id");
      return rows.map(toUser);
    },
    /** Whoever knew the old one is out: their sessions end, except the one that changes it. */
    async setPassword(id: string, passwordHash: string, keepSession = ""): Promise<void> {
      await tenant.query("update panel_users set password_hash = $3 where tenant_id = $1 and id = $2", id, passwordHash);
      await tenant.query("delete from panel_sessions where tenant_id = $1 and user_id = $2 and token_hash <> $3", id, keepSession);
    },
    /** Their sessions end with them. */
    async remove(id: string): Promise<boolean> {
      const { count } = await tenant.query("delete from panel_users where tenant_id = $1 and id = $2", id);
      return count > 0;
    },
    /** One change of the team at a time, so two people cannot remove the last two owners at once. */
    async lock(): Promise<void> {
      await tenant.query("select id from panel_users where tenant_id = $1 order by id for update");
    },
  };

  const sessions = {
    async create(tokenHash: string, userId: string, csrfToken: string, expiresAt: Timestamp): Promise<void> {
      await tenant.query("delete from panel_sessions where tenant_id = $1 and expires_at <= $2::timestamptz", nowOf(tenant));
      await tenant.query(
        "insert into panel_sessions (tenant_id, token_hash, user_id, csrf_token, expires_at) values ($1, $2, $3, $4, $5::timestamptz)",
        tokenHash,
        userId,
        csrfToken,
        expiresAt,
      );
    },
    async get(tokenHash: string): Promise<PanelSession | null> {
      const { rows } = await tenant.query<UserRow & { csrf_token: string }>(
        `select u.id, u.email, u.name, u.role, u.password_hash, s.csrf_token from panel_sessions s
         join panel_users u on u.tenant_id = s.tenant_id and u.id = s.user_id
         where s.tenant_id = $1 and s.token_hash = $2 and s.expires_at > $3::timestamptz`,
        tokenHash,
        nowOf(tenant),
      );
      if (rows[0] === undefined) return null;
      const { csrf_token, ...user } = rows[0];
      return { user: toUser(user), csrfToken: csrf_token };
    },
    async delete(tokenHash: string): Promise<void> {
      await tenant.query("delete from panel_sessions where tenant_id = $1 and token_hash = $2", tokenHash);
    },
  };

  const apiKeys = {
    async create(key: Omit<ApiKey, "createdAt" | "revokedAt">): Promise<void> {
      await tenant.query(
        "insert into api_keys (tenant_id, id, name, key_hash, scopes, created_at) values ($1, $2, $3, $4, $5::jsonb, $6::timestamptz)",
        key.id,
        key.name,
        key.keyHash,
        json(key.scopes),
        nowOf(tenant),
      );
    },
    async get(id: string): Promise<ApiKey | null> {
      const { rows } = await tenant.query<ApiKeyRow>("select id, name, key_hash, scopes, created_at, revoked_at from api_keys where tenant_id = $1 and id = $2", id);
      return rows[0] === undefined ? null : toApiKey(rows[0]);
    },
    async list(): Promise<ApiKey[]> {
      const { rows } = await tenant.query<ApiKeyRow>("select id, name, key_hash, scopes, created_at, revoked_at from api_keys where tenant_id = $1 order by created_at, id");
      return rows.map(toApiKey);
    },
    async revoke(id: string): Promise<boolean> {
      const { count } = await tenant.query("update api_keys set revoked_at = $3::timestamptz where tenant_id = $1 and id = $2 and revoked_at is null", id, nowOf(tenant));
      return count > 0;
    },
  };

  const limits = {
    /** Counts one more in the current window and returns how many there are. */
    async hit(key: string, windowMs: number): Promise<number> {
      const now = tenant.clock.now().getTime();
      const start = iso(new Date(now - (now % windowMs)));
      const { rows } = await tenant.query<{ hits: number }>(
        `insert into rate_counters as r (tenant_id, key, window_start, hits) values ($1, $2, $3::timestamptz, 1)
         on conflict (tenant_id, key, window_start) do update set hits = r.hits + 1
         returning hits`,
        key,
        start,
      );
      // The first of a window cleans the ones before it.
      if (rows[0]?.hits === 1) await tenant.query("delete from rate_counters where tenant_id = $1 and key = $2 and window_start < $3::timestamptz", key, start);
      return rows[0]?.hits ?? 1;
    },
  };

  return { inbox, deliveries, events, widgetKeys, connections, routes, users, sessions, apiKeys, limits, panel: panelOf(tenant), phone: phoneOf(tenant) };
}

export type ServerStore = ReturnType<typeof serverOf>;
