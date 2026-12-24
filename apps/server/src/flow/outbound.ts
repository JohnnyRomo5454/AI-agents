/** Everything that goes to a customer is saved first and sent by a job: a send that fails never pays the model again. */
import type { Conversation, Job, NumberedCitation, TenantId, TenantStore } from "@ai-agents/contracts";
import { splitForChannel } from "@ai-agents/channels";
import { toAppError } from "@ai-agents/core";
import type { ServerStore } from "@ai-agents/storage";
import { channelName, channelOf, type Runtime } from "../runtime.ts";

export const SEND = "send";

export interface Outgoing {
  author: "agent" | "staff";
  text: string;
  /** Same key, same message. */
  externalId: string;
  citations?: NumberedCitation[];
  options?: string[];
  runId?: string;
}

/** The number of a citation means something only where the sources can be opened. */
const withoutMarks = (text: string, citations: readonly NumberedCitation[]): string =>
  citations.length === 0 ? text : text.replace(/ ?\[(\d{1,3})\]/g, (mark, number: string) => (citations.some((one) => one.number === Number(number)) ? "" : mark));

/** Inside the transaction that decided to say it. The conversation must be locked. */
export async function queueMessage(
  runtime: Runtime,
  store: TenantStore,
  server: ServerStore,
  conversation: Conversation,
  { options = [], ...message }: Outgoing,
): Promise<{ id: string; created: boolean }> {
  const saved = await server.inbox.add({ conversationId: conversation.id, ...message }, conversation.channel);
  if (!saved.created) return saved;
  const channel = await channelOf(runtime, server, conversation);
  const written = conversation.channel === "web" ? message.text : withoutMarks(message.text, message.citations ?? []);
  // Without a channel it is kept too, and the job that sends it tells the team.
  const pieces = channel === null ? [{ text: written, options }] : splitForChannel(written, options, channel.capabilities);
  for (const [part, piece] of pieces.entries()) {
    await server.deliveries.add({
      id: `send:${saved.id}:${part}`,
      conversationId: conversation.id,
      messageId: saved.id,
      part,
      text: piece.text,
      options: piece.options ?? [],
    });
  }
  await store.jobs.enqueue({
    type: SEND,
    payload: { messageId: saved.id },
    conversationId: conversation.id,
    // In order, and apart from the answers: a send that waits to be tried again does not stop them.
    concurrencyKey: `send:${conversation.id}`,
    dedupeKey: `send:${saved.id}`,
  });
  return saved;
}

/** Sends the pieces of one message that are not sent yet. */
export async function sendMessage(runtime: Runtime, { tenantId, conversationId = "", payload }: Job): Promise<void> {
  const { messageId } = payload as { messageId: string };
  const count = await runtime.storage.forServer(tenantId, async (_, server) => (await server.deliveries.of(conversationId, messageId)).length);
  for (let part = 0; part < count; part++) {
    if (!(await sendPiece(runtime, tenantId, conversationId, messageId, part))) return;
  }
}

/** False when the rest of the message must not go either. */
async function sendPiece(runtime: Runtime, tenantId: TenantId, conversationId: string, messageId: string, part: number): Promise<boolean> {
  const { storage, clock } = runtime;
  const ready = await storage.forServer(tenantId, async (_, server) => {
    const conversation = await server.inbox.lock(conversationId);
    const message = await server.inbox.message(messageId);
    const delivery = (await server.deliveries.of(conversationId, messageId))[part];
    if (conversation === null || message === null || delivery === undefined) return "stop";
    if (delivery.status === "sent") return "next";
    if (delivery.status !== "pending" && delivery.status !== "sending") return "stop";

    const channel = await channelOf(runtime, server, conversation);
    // The web receives the same event once, however many times it is published.
    if (delivery.status === "sending" && channel?.name !== "web") {
      await server.deliveries.set(delivery.id, "unknown", { reason: "The server stopped while sending it" });
      return "check";
    }
    if (message.author === "agent" && conversation.status === "human") {
      await server.deliveries.set(delivery.id, "cancelled", { reason: "A person took over" });
      return "stop";
    }
    if (channel === null) {
      await server.deliveries.set(delivery.id, "held", { reason: `${channelName(conversation.channel)} was disconnected` });
      return "held";
    }
    const hours = channel.capabilities.replyWindowHours;
    const last = await server.inbox.lastFromCustomer(conversationId);
    if (hours !== undefined && (last === null || clock.now().getTime() - Date.parse(last) >= hours * 60 * 60_000)) {
      await server.deliveries.set(delivery.id, "held", { reason: `More than ${hours} hours after the last message of the customer` });
      return "held";
    }
    await server.deliveries.set(delivery.id, "sending");
    return { conversation, channel, delivery };
  });

  if (ready === "next") return true;
  if (ready === "stop") return false;
  if (ready === "check" || ready === "held") {
    await tellTeam(runtime, tenantId, conversationId, ready === "held" ? "A message is waiting for a person to send it" : "Check whether a message arrived");
    return false;
  }

  const { conversation, channel, delivery } = ready;
  try {
    const { externalId } = await channel.send({
      tenantId,
      to: conversation.customer,
      text: delivery.text,
      language: conversation.language,
      idempotencyKey: delivery.id,
      ...(delivery.options.length === 0 ? {} : { options: delivery.options }),
    });
    await storage.forServer(tenantId, (_, server) => server.deliveries.set(delivery.id, "sent", { externalId }));
    return true;
  } catch (cause) {
    const error = toAppError(cause);
    const status = error.retryable ? "pending" : error.code === "timeout" ? "unknown" : "held";
    await storage.forServer(tenantId, (_, server) => server.deliveries.set(delivery.id, status, { reason: `${error.code}: ${error.message}` }));
    // The queue tries again, and continues from this piece.
    if (error.retryable) throw error;
    runtime.logger.error("A message was not sent", { tenantId, conversationId, error });
    await tellTeam(
      runtime,
      tenantId,
      conversationId,
      status === "unknown" ? `Check whether a message arrived by ${channelName(conversation.channel)}` : `A message could not be sent by ${channelName(conversation.channel)}`,
    );
    return false;
  }
}

export async function tellTeam(runtime: Runtime, tenantId: TenantId, conversationId: string, title: string, message = title): Promise<void> {
  await runtime.alerts.send({ level: "warning", title, message, tenantId, context: { conversationId } });
}
