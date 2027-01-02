/** Steps 1 and 2 of the life of a message: once verified and parsed, it is saved and a job is queued. */
import { AppError, type ChannelName, type InboundMessage, type TenantId, type TenantStore } from "@ai-agents/contracts";
import type { ServerStore } from "@ai-agents/storage";
import { toWeb, type Runtime } from "../runtime.ts";

export const ANSWER = "answer";
/** Fewer than usual: somebody is waiting, and after the last one a person is called. */
export const ANSWER_ATTEMPTS = 3;

/** After this time without a word, whoever writes again gets the agent as it is now, with its new prices and rules. */
const NEW_START_MS = 6 * 60 * 60_000;

export interface Arrival {
  tenantId: TenantId;
  agentId: string;
  channel: ChannelName;
  /** The number or bot it came through, to answer by the same one. */
  connectionId?: string;
  message: InboundMessage;
}

export interface Received {
  conversationId: string;
  /** False: this delivery was already here, and nothing was done. */
  created: boolean;
}

export async function receive(runtime: Runtime, { tenantId, agentId, channel, connectionId, message }: Arrival): Promise<Received> {
  return runtime.storage.forServer(tenantId, async (store, server) => {
    // Before anything: an old delivery that comes again must not open a new conversation.
    const known = await server.inbox.conversationWith(channel, message.externalId);
    if (known !== null) return { conversationId: known, created: false };

    const conversation = await openConversation(store, server, { runtime, agentId, channel, message });
    const locked = await server.inbox.lock(conversation.id);
    const now = runtime.clock.now();
    // A question that waits for a yes was asked by the version of then, and stays with it.
    if (locked?.status === "ai" && locked.pendingApproval === undefined && now.getTime() - Date.parse(locked.lastMessageAt) > NEW_START_MS) {
      const latest = await store.agents.get(locked.agentId);
      if (latest !== null && latest.version !== locked.agentVersion) await server.inbox.useAgentVersion(locked.id, latest.version);
    }
    const saved = await server.inbox.add(
      {
        conversationId: conversation.id,
        author: "customer",
        text: message.text,
        externalId: message.externalId,
        // A clock ahead of ours must not put a message after the ones that come later.
        sentAt: Date.parse(message.sentAt) > now.getTime() ? now.toISOString() : message.sentAt,
        ...(message.askedAt === undefined ? {} : { askedAt: message.askedAt }),
        ...(message.attachment === undefined ? {} : { attachment: message.attachment }),
        ...(message.mediaId === undefined ? {} : { mediaId: message.mediaId }),
      },
      channel,
    );
    if (!saved.created) return { conversationId: conversation.id, created: false };
    // Another tab of the same visitor shows it too.
    if (channel === "web") {
      const stored = await server.inbox.message(saved.id);
      if (stored !== null) await server.events.add(conversation.id, "message", toWeb(stored), { key: `message:${saved.id}` });
    }
    if (connectionId !== undefined) await server.routes.set(conversation.id, connectionId);

    const { language } = runtime.guards.checkMessage(message.text);
    const customer = { ...conversation.customer, ...message.customer };
    await store.conversations.update(conversation.id, { customer, ...(language === undefined ? {} : { language }) });
    await store.jobs.enqueue({
      type: ANSWER,
      payload: null,
      conversationId: conversation.id,
      concurrencyKey: conversation.id,
      dedupeKey: `answer:${saved.id}`,
      maxAttempts: ANSWER_ATTEMPTS,
      // Who writes in pieces gets one answer.
      runAt: new Date(now.getTime() + runtime.settings.debounceMs).toISOString(),
    });
    return { conversationId: conversation.id, created: true };
  });
}

async function openConversation(
  store: TenantStore,
  server: ServerStore,
  { runtime, agentId, channel, message }: { runtime: Runtime; agentId: string; channel: ChannelName; message: InboundMessage },
) {
  const { channelUserId } = message.customer;
  const open = await store.conversations.findOpen(channel, channelUserId);
  if (open !== null) return open;

  const blueprint = await store.agents.get(agentId);
  if (blueprint === null) throw new AppError("not_found", `There is no agent ${agentId}`);
  const language = runtime.guards.checkMessage(message.text).language ?? blueprint.languages[0] ?? "en";
  try {
    return await store.conversations.create({
      channel,
      agentId,
      agentVersion: blueprint.version,
      customer: message.customer,
      language: blueprint.languages.includes(language) ? language : (blueprint.languages[0] ?? "en"),
      status: "ai",
    });
  } catch (error) {
    // Two first messages at the same time: the other one opened it.
    if (!(error instanceof AppError) || error.code !== "conflict") throw error;
    const other = await server.inbox.conversationWith(channel, message.externalId);
    const found = other === null ? await store.conversations.findOpen(channel, channelUserId) : await store.conversations.get(other);
    if (found === null) throw new AppError("unavailable", "The conversation is changing: try again");
    return found;
  }
}
