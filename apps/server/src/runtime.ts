import type { Instruments } from "./telemetry/instruments.ts";
import { CHAT_AGENT_ID } from "@ai-agents/receptionist";
import type { AgentBlueprint, Channel, ChannelName, Clock, Conversation, Guards, TenantId, Tool } from "@ai-agents/contracts";
import type { AgentEngine, ToolRegistry } from "@ai-agents/agent-engine";
import type { Connections } from "@ai-agents/connectors";
import type { DocumentProcess, DocumentReview } from "@ai-agents/documents";
import { TelegramChannel, WebChannel, WhatsAppChannel } from "@ai-agents/channels";
import type { Knowledge } from "@ai-agents/knowledge";
import type { Evaluated } from "./evaluations.ts";
import type { Phones } from "./phone/phones.ts";
import type { Alerts, IdGenerator, Logger } from "@ai-agents/core";
import type { ChannelConnection, PostgresStorage, ServerStore, StoredMessage } from "@ai-agents/storage";
import { decryptSecrets, type TokenSource } from "./secrets.ts";
import type { Listener, Viewer } from "./readers.ts";
import type { Settings } from "./settings.ts";

export interface DemoAccount {
  business: string;
  businessName: string;
  email: string;
  password: string;
  role: "owner" | "agent" | "viewer";
}

export interface Documents {
  reader: DocumentProcess;
  review: DocumentReview;
}

/** Everything the server and the worker share. They keep nothing else in memory, so there can be many of them. */
export interface Runtime {
  storage: PostgresStorage;
  /** What the server says about itself. */
  measure: Instruments;
  engine: AgentEngine;
  /** Undefined when this server does not read documents. */
  documents?: Documents;
  knowledge: Knowledge;
  /** Undefined when this server has no app registered with any provider. */
  connections?: Connections;
  /** Undefined when this server answers no phone. */
  phones?: Phones;
  /** Every tool that an assistant of this server can have. */
  toolList: readonly Tool[];
  /** An engine that remembers nothing, to try a draft with these tools. */
  draftEngine: (tools: readonly Tool[]) => AgentEngine;
  /** Undefined for an assistant without test cases. */
  evaluations?: (tenantId: TenantId, agentId: string) => ((blueprint: AgentBlueprint) => Promise<Evaluated>) | undefined;
  /** Accounts that the login screen offers. Empty unless this server only holds invented data. */
  demoAccounts: DemoAccount[];
  /** The same registry of the engine: what a tool does decides whether an answer can still be started again. */
  tools: ToolRegistry;
  guards: Guards;
  clock: Clock;
  ids: IdGenerator;
  token: TokenSource;
  logger: Logger;
  alerts: Alerts;
  settings: Settings;
  /** Signs the visitor tokens and encrypts the keys of the channels. */
  serverSecret: string;
  /** How the providers are called. The tests and demos put fake ones here. */
  fetch: { whatsapp?: typeof fetch; telegram?: typeof fetch };
  /** What reads the voice messages and the pictures of the customers. Without one, they are asked to write. */
  readers: { listen?: Listener; look?: Viewer };
  /** How Telegram waits between messages. */
  wait?: (ms: number) => Promise<void>;
}

/** Who answers an agent: the written assistant of a business with a phone folder has its own calendar and tools. */
export function assistantOf(runtime: Runtime, tenantId: TenantId, agentId: string): { engine: AgentEngine; tools: ToolRegistry } {
  const own = agentId === CHAT_AGENT_ID ? runtime.phones?.lineOf(tenantId)?.chat : undefined;
  return own ?? runtime;
}

export function connectionChannel(runtime: Runtime, connection: ChannelConnection): WhatsAppChannel | TelegramChannel {
  const secrets = decryptSecrets(connection.secrets, runtime.serverSecret);
  const { clock, fetch: fake, wait } = runtime;
  if (connection.channel === "whatsapp") {
    return new WhatsAppChannel({
      appSecret: secrets.appSecret ?? "",
      verifyToken: secrets.verifyToken ?? "",
      accessToken: secrets.accessToken ?? "",
      phoneNumberId: connection.config.phoneNumberId ?? "",
      clock,
      ...(connection.config.apiVersion === undefined ? {} : { apiVersion: connection.config.apiVersion }),
      ...(fake.whatsapp === undefined ? {} : { fetch: fake.whatsapp }),
    });
  }
  return new TelegramChannel({
    botToken: secrets.botToken ?? "",
    secretToken: secrets.secretToken ?? "",
    clock,
    ...(fake.telegram === undefined ? {} : { fetch: fake.telegram }),
    ...(wait === undefined ? {} : { wait }),
  });
}

/** The channel that a conversation is answered through. What the web sends becomes a live event. Null when the business disconnected it. */
export async function channelOf(runtime: Runtime, server: ServerStore, conversation: Conversation): Promise<Channel | null> {
  if (conversation.channel === "web") {
    return new WebChannel({
      secret: runtime.serverSecret,
      clock: runtime.clock,
      publish: ({ tenantId, idempotencyKey }) => publishToWeb(runtime, tenantId, conversation.id, idempotencyKey),
    });
  }
  const connectionId = await server.routes.get(conversation.id);
  const connection = connectionId === null ? null : await server.connections.get(connectionId);
  return connection === null ? null : connectionChannel(runtime, connection);
}

/** A message as the widget receives it, live or when the page is loaded again. */
export function toWeb({ id, author, text, citations, createdAt, runId, externalId }: StoredMessage, options: readonly string[] = []) {
  return {
    id,
    author,
    text,
    citations,
    createdAt,
    options,
    ...(runId === undefined || author === "customer" ? {} : { runId }),
    // The id that the widget chose: it recognizes the ones that it is still showing as "sending".
    ...(author === "customer" && externalId !== undefined ? { clientId: externalId.slice(externalId.indexOf(":") + 1) } : {}),
  };
}

/** The key of a delivery is `send:<message>:<part>`: the event carries the whole message, so one is enough. */
async function publishToWeb(runtime: Runtime, tenantId: TenantId, conversationId: string, idempotencyKey: string): Promise<void> {
  const messageId = idempotencyKey.split(":")[1] ?? "";
  await runtime.storage.forServer(tenantId, async (_, server) => {
    await server.inbox.lock(conversationId);
    const message = await server.inbox.message(messageId);
    if (message === null) return;
    const [first] = await server.deliveries.of(conversationId, messageId);
    if (message.runId !== undefined) await server.events.removeLive(conversationId, message.runId);
    await server.events.add(conversationId, "message", toWeb(message, first?.options), { key: `message:${messageId}` });
  });
}

export const channelName = (channel: ChannelName): string => ({ web: "Web", whatsapp: "WhatsApp", telegram: "Telegram", voice: "Phone", email: "Email" })[channel];
