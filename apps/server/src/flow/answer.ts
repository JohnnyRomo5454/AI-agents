/**
 * Steps 3 to 7 of the life of a message.
 *
 * The rule for a message that arrives while the agent is answering: the answer is started again, with both, only
 * while nothing was done and nothing was shown. After a tool that changes something, a question of approval, a
 * handoff or a sentence that the visitor of the web already read, the answer is finished and the new message gets
 * its own. A person who writes without stopping is answered after `maxWaitMs`.
 */
import {
  AppError,
  type AgentBlueprint,
  type AgentEvent,
  type Conversation,
  type Job,
  type ModelMessage,
  type RunResult,
  type TenantId,
  type TenantStore,
} from "@ai-agents/contracts";
import { approvalIdOf, asksForPerson, readReply, type AgentRun } from "@ai-agents/agent-engine";
import { abortError } from "@ai-agents/core";
import { CHAT_AGENT_ID } from "@ai-agents/receptionist";
import type { ServerStore, StoredMessage } from "@ai-agents/storage";
import { queueChatNotices } from "../phone/after-call.ts";
import { assistantOf, type Runtime } from "../runtime.ts";
import { attachmentNote, cannotRead, couldNotRead, YES_NO } from "../texts.ts";
import { noteSpending } from "./budget.ts";
import { canRead, readMedia } from "./media.ts";
import { queueMessage, tellTeam } from "./outbound.ts";
import { ANSWER, ANSWER_ATTEMPTS } from "./receive.ts";
import { startHandoff } from "./team.ts";

export const DECIDE = "decide";
/** Earlier turns that the engine receives. It summarizes what does not fit. */
const HISTORY_ENTRIES = 30;

interface Turn {
  tenantId: TenantId;
  conversation: Conversation;
  blueprint: AgentBlueprint;
  runId: string;
  history: ModelMessage[];
  /** Empty for the decision of somebody of the team. */
  batch: StoredMessage[];
  /** Messages that arrive now can still start it again. */
  mayRestart: boolean;
  /** An earlier attempt was cut, maybe after showing something. */
  isRetry: boolean;
}

const textOf = (message: StoredMessage): string =>
  [message.text, message.attachment === undefined ? "" : attachmentNote(message.attachment)].filter((part) => part !== "").join("\n");

const userTurn = (text: string): ModelMessage => ({ role: "user", parts: [{ type: "text", text }] });

/** While a person attends, what the customer writes is kept for the agent to know later, and nothing is answered. */
export async function noteUnanswered(store: TenantStore, server: ServerStore, conversationId: string): Promise<void> {
  for (const message of [...(await server.inbox.unfinished(conversationId)), ...(await server.inbox.unclaimed(conversationId))]) {
    const key = `seen_${message.id}`;
    await server.inbox.claim([message.id], key);
    await store.history.append(conversationId, key, [userTurn(textOf(message))]);
  }
}

/** Takes the messages that this run answers. Null when there is nothing to do yet, or at all. `unread`: one that can still be read has just arrived. */
async function takeTurn(runtime: Runtime, tenantId: TenantId, conversationId: string): Promise<Turn | "unread" | null> {
  const { clock, settings } = runtime;
  return runtime.storage.forServer(tenantId, async (store, server) => {
    const conversation = await server.inbox.lock(conversationId);
    if (conversation === null || conversation.status === "closed") return null;
    if (conversation.status !== "ai") {
      await noteUnanswered(store, server, conversationId);
      return null;
    }

    const isChat = conversation.agentId === CHAT_AGENT_ID && runtime.phones?.lineOf(tenantId)?.chat !== undefined;
    let batch = await server.inbox.unfinished(conversationId);
    let runId = batch[0]?.runId;
    // An attempt that was cut may have used a confirmation already, and only this same run knows it.
    const isRetry = runId !== undefined;
    let startsWithReply = false;
    if (runId === undefined) {
      const pending = await server.inbox.unclaimed(conversationId);
      if (pending.length === 0) return null;
      const arrived = pending.map(({ createdAt }) => Date.parse(createdAt));
      const now = clock.now().getTime();
      // The job of the newest message answers all of them.
      if (now - Math.max(...arrived) < settings.debounceMs && now - Math.min(...arrived) < settings.maxWaitMs) return null;
      if (pending.some(({ mediaId }) => mediaId !== undefined)) return "unread";

      const [first] = pending;
      // Existing agents answer a separate question after a yes in its own turn.
      startsWithReply = conversation.pendingApproval?.by === "customer" && first !== undefined && readReply(first.text) !== "other" && !asksForPerson(first.text);
      // In a chat "yes" and "but at noon" can be two parts of the same reply.
      // Keep them together so that the engine cannot approve the original time.
      batch = startsWithReply && !isChat ? pending.slice(0, 1) : pending;
      runId = `run_${batch.at(-1)?.id ?? ""}`;
      await server.inbox.claim(batch.map(({ id }) => id), runId);
    }
    const approval = conversation.pendingApproval;
    if (isChat && conversation.channel === "whatsapp" && approval?.by === "customer" && approval.id !== approvalIdOf(runId) && readReply(batch.map(textOf).join("\n")) === "yes") {
      // Queuing a question does not mean it reached WhatsApp. Its timestamps have one-second precision.
      const question = await server.deliveries.lastQuestion(conversationId);
      const sent = Date.parse(batch[0]?.sentAt ?? "");
      if (question?.sentAt === undefined || approvalIdOf(question.runId) !== approval.id || !(sent + 1000 > Date.parse(question.sentAt))) {
        await store.conversations.takeApproval(conversationId, approval.id);
      }
    }
    const blueprint = await store.agents.get(conversation.agentId, conversation.agentVersion);
    if (blueprint === null) throw new AppError("not_found", "The agent of the conversation does not exist");
    const oldest = Math.min(...batch.map(({ createdAt }) => Date.parse(createdAt)));
    return {
      tenantId,
      conversation,
      blueprint,
      runId,
      batch,
      history: await store.history.recent(conversationId, HISTORY_ENTRIES),
      isRetry,
      // A "yes" that was accepted is used up: starting again would lose what it confirmed.
      mayRestart: !isRetry && !startsWithReply && clock.now().getTime() - oldest < settings.maxWaitMs,
    };
  });
}

export async function answerConversation(runtime: Runtime, { tenantId, conversationId = "" }: Job, signal: AbortSignal): Promise<void> {
  let turn: Awaited<ReturnType<typeof takeTurn>>;
  do {
    await readMedia(runtime, tenantId, conversationId, signal);
    turn = await takeTurn(runtime, tenantId, conversationId);
  } while (turn === "unread");
  if (turn === null) return;
  const { batch, conversation, blueprint, runId, history } = turn;

  if (batch.every((message) => message.text === "" && message.attachment !== undefined)) return refuseAttachments(runtime, turn);

  const interrupt = new AbortController();
  const { sentAt, askedAt } = batch.at(-1) ?? {};
  const run = assistantOf(runtime, tenantId, blueprint.id).engine.run({
    runId,
    conversationId,
    blueprint,
    language: conversation.language,
    history,
    message: batch.map(textOf).join("\n"),
    ...(sentAt === undefined ? {} : { sentAt }),
    ...(askedAt === undefined ? {} : { askedAt }),
    signal: AbortSignal.any([signal, interrupt.signal]),
  });
  await follow(runtime, turn, run, signal, interrupt);
}

/** Somebody of the team approved or rejected: the engine runs exactly what was stored. */
export async function decideApproval(runtime: Runtime, { tenantId, conversationId = "", payload, attempt }: Job, signal: AbortSignal): Promise<void> {
  const { approvalId, approved } = payload as { approvalId: string; approved: boolean };
  const runId = `run_decide_${approvalId}`;
  const turn = await runtime.storage.forServer(tenantId, async (store, server): Promise<Turn | null> => {
    const conversation = await server.inbox.lock(conversationId);
    if (conversation === null || conversation.status === "closed" || (await store.history.get(conversationId, runId)) !== null) return null;
    const blueprint = await store.agents.get(conversation.agentId, conversation.agentVersion);
    if (blueprint === null) throw new AppError("not_found", "The agent of the conversation does not exist");
    const history = await store.history.recent(conversationId, HISTORY_ENTRIES);
    return { tenantId, conversation, blueprint, runId, history, batch: [], mayRestart: false, isRetry: attempt > 1 };
  });
  if (turn === null) return;
  const { conversation, blueprint, history } = turn;
  const interrupt = new AbortController();
  const run = assistantOf(runtime, tenantId, blueprint.id).engine.decide({
    runId,
    conversationId,
    blueprint,
    language: conversation.language,
    history,
    approvalId,
    approved,
    signal: AbortSignal.any([signal, interrupt.signal]),
  });
  await follow(runtime, turn, run, signal, interrupt);
}

interface Seen {
  /** Something was done or shown that cannot be taken back. */
  committed: boolean;
  handoff?: Extract<AgentEvent, { type: "handoff" }>;
  approval?: Extract<AgentEvent, { type: "approval_needed" }>["approval"];
}

/** Reads the run as it happens: what the web shows live, and whether it must stop. */
async function follow(runtime: Runtime, turn: Turn, run: AgentRun, jobSignal: AbortSignal, interrupt: AbortController): Promise<void> {
  const { tenantId, conversation, blueprint, runId, batch, mayRestart, isRetry } = turn;
  const tools = assistantOf(runtime, tenantId, blueprint.id).tools.forAgent(blueprint);
  const isWeb = conversation.channel === "web";
  const seen: Seen = { committed: batch.length === 0 };
  let result: RunResult | undefined;
  if (isWeb && isRetry) {
    // The answer is written again from the beginning.
    await runtime.storage.forServer(tenantId, async (_, server) => {
      await server.inbox.lock(conversation.id);
      await server.events.removeLive(conversation.id, runId);
      await server.events.add(conversation.id, "restart", { runId });
    });
  }

  for await (const event of run) {
    if (event.type === "finished") result = event.result;
    else if (event.type === "handoff") [seen.handoff, seen.committed] = [event, true];
    else if (event.type === "approval_needed") [seen.approval, seen.committed] = [event.approval, true];
    else if (!interrupt.signal.aborted) {
      // While the run is not cancelled: a person who took over, or a message that changes what is asked.
      const stop = await runtime.storage.forServer(tenantId, async (_, server) => {
        const current = await server.inbox.lock(conversation.id);
        if (current === null || (current.status !== "ai" && batch.length > 0)) return true;
        if (mayRestart && !seen.committed && (await server.inbox.unclaimed(conversation.id)).length > 0) return true;
        if (isWeb && event.type === "text") await server.events.add(conversation.id, "delta", { runId, text: event.delta }, { runId });
        return false;
      });
      if (stop) interrupt.abort();
      else if ((isWeb && event.type === "text") || (event.type === "tool_started" && tools.get(event.tool)?.tool.effect !== "read")) seen.committed = true;
    }
  }
  // The server is stopping or the job took too long: it is tried again, and the engine knows what was done.
  if (jobSignal.aborted) throw abortError(jobSignal);
  if (result === undefined) throw new AppError("internal", "The run ended without a result");
  await save(runtime, turn, seen, result, run.messages);
}

/** The history without what the agent said: nobody read it. What the tools did stays. */
const unsaid = (messages: readonly ModelMessage[]): ModelMessage[] =>
  messages.flatMap((message): ModelMessage[] => (message.role !== "assistant" ? [message] : message.toolCalls.length === 0 ? [] : [{ ...message, text: "" }]));

async function save(runtime: Runtime, turn: Turn, seen: Seen, result: RunResult, messages: readonly ModelMessage[]): Promise<void> {
  const { tenantId, runId, batch, mayRestart } = turn;
  const conversationId = turn.conversation.id;
  const handedOff = await runtime.storage.forServer(tenantId, async (store, server) => {
    const conversation = await server.inbox.lock(conversationId);
    // Deleted meanwhile, or already saved by an earlier attempt.
    if (conversation === null || (await store.history.get(conversationId, runId)) !== null) return false;
    const addCost = async (): Promise<void> => {
      if (result.costUsd <= 0) return;
      await store.costs.add({ runId, kind: "model", provider: "agent", model: turn.blueprint.id, costUsd: result.costUsd, at: runtime.clock.now().toISOString() });
    };
    const taken = conversation.status === "human" || conversation.status === "closed" || (conversation.status === "waiting_human" && batch.length > 0);
    const newer = (await server.inbox.unclaimed(conversationId)).length > 0;
    if (!taken && newer && mayRestart && !seen.committed) {
      await server.inbox.release(runId);
      // Nobody will read that answer, and it was paid all the same.
      await addCost();
      await server.events.removeLive(conversationId, runId);
      await queueAgain(store, conversationId, `restart:${runId}:${result.runId}`);
      return false;
    }

    const line = turn.blueprint.id === CHAT_AGENT_ID ? runtime.phones?.lineOf(tenantId) : undefined;
    if (line?.chat !== undefined) await queueChatNotices(store, server, line, conversation, runId, !taken && conversation.status === "ai" ? seen.handoff?.summary : undefined);
    await store.history.append(conversationId, runId, taken ? unsaid(messages) : [...messages]);
    await addCost();
    if (taken) {
      await server.events.removeLive(conversationId, runId);
      return false;
    }
    if (result.text !== "") {
      await queueMessage(runtime, store, server, conversation, {
        author: "agent",
        text: result.text,
        externalId: `run:${runId}`,
        citations: result.citations,
        runId,
        ...(seen.approval?.by === "customer" ? { options: [...YES_NO[conversation.language]] } : {}),
      });
    }
    if (newer) await queueAgain(store, conversationId, `after:${runId}`);
    if (seen.handoff === undefined || conversation.status !== "ai") return false;
    await startHandoff(runtime, store, server, conversation, seen.handoff.reason);
    return true;
  });

  if (result.costUsd > 0) await noteSpending(runtime, tenantId);
  if (handedOff && seen.handoff !== undefined) {
    await tellTeam(runtime, tenantId, conversationId, "A conversation needs a person", seen.handoff.summary);
  }
  if (seen.approval?.by === "staff") await tellTeam(runtime, tenantId, conversationId, "Something waits for your approval", seen.approval.description);
}

/** For messages that no queued job may be left to answer. */
async function queueAgain(store: TenantStore, conversationId: string, key: string): Promise<void> {
  await store.jobs.enqueue({ type: ANSWER, payload: null, conversationId, concurrencyKey: conversationId, dedupeKey: key, maxAttempts: ANSWER_ATTEMPTS });
}

/** Only audio, pictures or places: a kind answer, without the model. */
async function refuseAttachments(runtime: Runtime, turn: Turn): Promise<void> {
  const { tenantId, runId, batch } = turn;
  const conversationId = turn.conversation.id;
  await runtime.storage.forServer(tenantId, async (store, server) => {
    const conversation = await server.inbox.lock(conversationId);
    if (conversation === null || conversation.status !== "ai") return;
    const { attachment: kind = "other" } = batch.at(-1) ?? {};
    const text = (canRead(runtime, { attachment: kind }) ? couldNotRead : cannotRead)(kind, conversation.language);
    const { created } = await store.history.append(conversationId, runId, [userTurn(batch.map(textOf).join("\n")), { role: "assistant", text, toolCalls: [] }]);
    if (created) await queueMessage(runtime, store, server, conversation, { author: "agent", text, externalId: `run:${runId}`, runId });
    if ((await server.inbox.unclaimed(conversationId)).length > 0) await queueAgain(store, conversationId, `after:${runId}`);
  });
}
