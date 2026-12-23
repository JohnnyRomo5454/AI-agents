/** Human attention: handing off, taking over, answering, giving back, closing and approving. */
import { AppError, type Conversation, type HandoffReason, type Job, type TenantId, type TenantStore } from "@ai-agents/contracts";
import type { ServerStore } from "@ai-agents/storage";
import { nameOfActor, namesOf } from "../http/names.ts";
import type { Runtime } from "../runtime.ts";
import { STILL_WAITING } from "../texts.ts";
import { DECIDE, noteUnanswered } from "./answer.ts";
import { queueMessage, tellTeam } from "./outbound.ts";

export const REMIND = "handoff_reminder";

const changed = (server: ServerStore, conversation: Pick<Conversation, "id" | "status">): Promise<void> =>
  server.events.add(conversation.id, "status", { status: conversation.status });

/** Inside the transaction that hands off: the agent is silent from now on, and somebody is reminded. */
export async function startHandoff(runtime: Runtime, store: TenantStore, server: ServerStore, conversation: Conversation, reason: HandoffReason): Promise<void> {
  const now = runtime.clock.now();
  await store.conversations.update(conversation.id, { handoffReason: reason });
  await changed(server, await store.conversations.changeStatus(conversation.id, conversation.status, "waiting_human"));
  await server.inbox.setHandoffAt(conversation.id, now.toISOString());
  await store.jobs.enqueue({
    type: REMIND,
    payload: { since: now.toISOString() },
    conversationId: conversation.id,
    dedupeKey: `handoff:${conversation.id}:${now.toISOString()}`,
    runAt: new Date(now.getTime() + runtime.settings.handoffReminderMs).toISOString(),
  });
}

/** The answer failed for good, and not because of the model: the customer is not left waiting for nothing. */
export async function callPerson(runtime: Runtime, { tenantId, conversationId = "", id }: Job): Promise<void> {
  const called = await runtime.storage.forServer(tenantId, async (store, server) => {
    const conversation = await server.inbox.lock(conversationId);
    if (conversation?.status !== "ai") return false;
    const blueprint = await store.agents.get(conversation.agentId, conversation.agentVersion);
    await noteUnanswered(store, server, conversationId);
    const text = blueprint?.handoff.message[conversation.language] ?? STILL_WAITING[conversation.language];
    const key = `failed:${id}`;
    await store.history.append(conversationId, key, [{ role: "assistant", text, toolCalls: [] }]);
    await queueMessage(runtime, store, server, conversation, { author: "agent", text, externalId: key });
    await startHandoff(runtime, store, server, conversation, "tool_failed");
    return true;
  });
  if (called) await tellTeam(runtime, tenantId, conversationId, "A conversation needs a person", "The agent could not answer because of a problem of the system");
}

/** Nobody took it: the team is told again, and the customer is told the truth. Once. */
export async function remindHandoff(runtime: Runtime, { tenantId, conversationId = "", payload }: Job): Promise<void> {
  const { since } = payload as { since: string };
  const waiting = await runtime.storage.forServer(tenantId, async (store, server) => {
    const conversation = await server.inbox.lock(conversationId);
    if (conversation?.status !== "waiting_human" || (await server.inbox.handoffAt(conversationId)) !== since) return false;
    const text = STILL_WAITING[conversation.language];
    const key = `reminder:${conversationId}:${since}`;
    const { created } = await store.history.append(conversationId, key, [{ role: "assistant", text, toolCalls: [] }]);
    if (created) await queueMessage(runtime, store, server, conversation, { author: "agent", text, externalId: key });
    return true;
  });
  if (waiting) await tellTeam(runtime, tenantId, conversationId, "A conversation is still waiting for a person");
}

const missing = (): AppError => new AppError("not_found", "There is no such conversation");

async function locked(server: ServerStore, conversationId: string): Promise<Conversation> {
  const conversation = await server.inbox.lock(conversationId);
  if (conversation === null) throw missing();
  return conversation;
}

/** Refuses when another person attends it: two people never answer the same customer without knowing. */
async function notSomebodyElses(server: ServerStore, conversationId: string, actor: string): Promise<void> {
  const holder = await server.panel.takenBy(conversationId);
  if (holder === null || holder === actor) return;
  throw new AppError("conflict", `${nameOfActor(await namesOf(server), holder)} is attending this conversation`);
}

/**
 * From now on the agent is silent, also with an answer that was on its way. `force` takes it from another person,
 * who is told so the next time they write.
 */
export function takeOver(runtime: Runtime, tenantId: TenantId, conversationId: string, actor: string, force = false): Promise<Conversation> {
  return runtime.storage.forServer(tenantId, async (store, server) => {
    const conversation = await locked(server, conversationId);
    if (conversation.status === "closed") throw new AppError("conflict", "The conversation is closed");
    if (conversation.status === "human") {
      if (!force) {
        await notSomebodyElses(server, conversationId, actor);
        throw new AppError("conflict", "Somebody already attends this conversation");
      }
      await server.panel.setTakenBy(conversationId, actor);
      await changed(server, conversation);
      return conversation;
    }
    const taken = await store.conversations.changeStatus(conversationId, conversation.status, "human");
    await server.panel.setTakenBy(conversationId, actor);
    // From now on a "yes" answers the person, not what the agent had asked.
    if (conversation.pendingApproval?.by === "customer") await store.conversations.setApproval(conversationId, null);
    await server.deliveries.cancelOfAgent(conversationId);
    await server.inbox.setHandoffAt(conversationId, null);
    await changed(server, taken);
    return taken;
  });
}

/** `key` identifies this reply: sending the request again sends it once. */
export function replyAsStaff(runtime: Runtime, tenantId: TenantId, conversationId: string, text: string, key: string, actor: string): Promise<{ messageId: string }> {
  return runtime.storage.forServer(tenantId, async (store, server) => {
    const conversation = await locked(server, conversationId);
    if (conversation.status !== "human") throw new AppError("conflict", "Take the conversation before answering it");
    await notSomebodyElses(server, conversationId, actor);
    const { id, created } = await queueMessage(runtime, store, server, conversation, { author: "staff", text, externalId: `staff:${conversationId}:${key}` });
    // The agent reads it later as part of the conversation.
    if (created) await store.history.append(conversationId, id, [{ role: "assistant", text: `(Written by a person of the team) ${text}`, toolCalls: [] }]);
    return { messageId: id };
  });
}

/** Back to the agent. What arrived while a person attended is not answered now. */
export function giveBack(runtime: Runtime, tenantId: TenantId, conversationId: string): Promise<Conversation> {
  return runtime.storage.forServer(tenantId, async (store, server) => {
    const conversation = await locked(server, conversationId);
    if (conversation.status !== "human" && conversation.status !== "waiting_human") {
      throw new AppError("conflict", `The conversation is not with a person: it is "${conversation.status}"`);
    }
    await noteUnanswered(store, server, conversationId);
    const back = await store.conversations.changeStatus(conversationId, conversation.status, "ai");
    await server.inbox.setHandoffAt(conversationId, null);
    await server.panel.setTakenBy(conversationId, null);
    await changed(server, back);
    return back;
  });
}

export function closeConversation(runtime: Runtime, tenantId: TenantId, conversationId: string): Promise<Conversation> {
  return runtime.storage.forServer(tenantId, async (store, server) => {
    const conversation = await locked(server, conversationId);
    if (conversation.status === "closed") return conversation;
    const closed = await store.conversations.changeStatus(conversationId, conversation.status, "closed");
    await server.panel.setTakenBy(conversationId, null);
    await changed(server, closed);
    return closed;
  });
}

/** Only queues it: the worker runs exactly what was stored, once. */
export function decideByStaff(runtime: Runtime, tenantId: TenantId, conversationId: string, approvalId: string, approved: boolean): Promise<void> {
  return runtime.storage.forServer(tenantId, async (store, server) => {
    const conversation = await locked(server, conversationId);
    const pending = conversation.pendingApproval;
    if (conversation.status === "closed" || pending?.id !== approvalId || pending.by !== "staff") {
      throw new AppError("conflict", "That is no longer waiting for approval");
    }
    const { created } = await store.jobs.enqueue({
      type: DECIDE,
      payload: { approvalId, approved },
      conversationId,
      concurrencyKey: conversationId,
      // The first decision is the one that counts.
      dedupeKey: `decide:${approvalId}`,
    });
    if (!created) throw new AppError("conflict", "That was already decided");
  });
}
