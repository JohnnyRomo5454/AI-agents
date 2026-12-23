/** What the screens of the panel read: home, conversations, approvals, knowledge, calls and costs. */
import { AppError, type KnowledgeStore, type SourceType, type TenantId } from "@ai-agents/contracts";
import { topicOf } from "@ai-agents/knowledge";
import { z } from "zod";
import type { Runtime } from "../runtime.ts";
import { authorize } from "./auth.ts";
import { nameOfActor, namesOf } from "./names.ts";
import type { Routes } from "./routes.ts";
import * as answers from "./schemas.ts";

const DAY_MS = 24 * 60 * 60_000;

/** Midnight UTC, `days` days counting today. */
export function sinceDays(now: Date, days: number): string {
  return new Date((Math.floor(now.getTime() / DAY_MS) - days + 1) * DAY_MS).toISOString();
}

const days = z.coerce.number().int().min(1).max(365).default(30);
const periodQuery = z.object({ days });
const listQuery = z.object({
  status: answers.conversationStatus.optional(),
  outcome: answers.outcome.optional(),
  channel: answers.channel.optional(),
  days: z.coerce.number().int().min(1).max(365).optional(),
  search: z.string().max(100).optional(),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});
const unansweredQuery = z.object({ days: z.coerce.number().int().min(1).max(365).optional() });
const callsQuery = z.object({ cursor: z.string().max(500).optional(), limit: z.coerce.number().int().min(1).max(200).optional() });
const SOURCE_TYPES = ["pdf", "docx", "markdown", "html", "text", "csv", "faq"] as const satisfies readonly SourceType[];
const collectionName = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
const uploadBody = z.object({
  title: z.string().trim().min(1).max(200),
  collection: collectionName,
  type: z.enum(SOURCE_TYPES),
  content: z.base64().min(1),
  validUntil: z.iso.datetime().optional(),
});
const searchBody = z.object({ query: z.string().trim().min(1).max(500), collections: z.array(collectionName).max(20).optional() });
const answerBody = z.object({ topic: z.string().min(1).max(200), question: z.string().trim().min(3).max(500), answer: z.string().trim().min(3).max(4000), collection: collectionName });
const topicBody = z.object({ topic: z.string().min(1).max(200) });

export const budgetOf = async (runtime: Runtime, tenantId: TenantId): Promise<{ dailyBudgetUsd: number; alertShare: number; spentTodayUsd: number }> => {
  const settings = await runtime.storage.getTenant(tenantId);
  const spentTodayUsd = await runtime.storage.forTenant(tenantId, (store) => store.costs.totalSince(sinceDays(runtime.clock.now(), 1)));
  return { dailyBudgetUsd: settings?.dailyBudgetUsd ?? 0, alertShare: settings?.alertShare ?? 0.8, spentTodayUsd };
};

/** Every page of the documents of the knowledge. A business has tens of them, not thousands. */
async function allSources(knowledge: KnowledgeStore) {
  const items = [];
  let cursor: string | undefined;
  do {
    const page = await knowledge.list({}, { limit: 200, ...(cursor === undefined ? {} : { cursor }) });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  return items;
}

export function panelRoutes(routes: Routes, runtime: Runtime): void {
  const { storage, clock, knowledge } = runtime;

  routes.add({ method: "get", path: "/v1/panel/overview", summary: "The numbers of the home screen, and what waits for somebody", door: "staff", query: periodQuery, answer: answers.overview }, async (context, { query }) => {
    const { tenantId } = await authorize(runtime, context, "read");
    const since = sinceDays(clock.now(), query.days);
    const { totals, byDay, waiting } = await storage.forServer(tenantId, async (store, server) => {
      const needsApproval = await server.panel.conversations({ needsApproval: true }, { limit: 200 });
      const inbox = await server.panel.conversations({ status: "waiting_human" }, { limit: 200 });
      const review = await store.documents.list({ status: "needs_review" }, { limit: 200 });
      const duplicates = await store.documents.list({ status: "duplicate" }, { limit: 200 });
      return {
        totals: await server.panel.overview(since),
        byDay: await server.panel.daily(since),
        waiting: { conversations: inbox.items.length, approvals: needsApproval.items.length, documents: review.items.length + duplicates.items.length },
      };
    });
    return { since, totals, days: byDay, waiting, budget: await budgetOf(runtime, tenantId) };
  });

  routes.add({ method: "get", path: "/v1/panel/conversations", summary: "Conversations with their last message and how they ended", door: "staff", query: listQuery, answer: answers.conversationList }, async (context, { query }) => {
    const { tenantId } = await authorize(runtime, context, "read");
    const { status, outcome, channel, days: period, search, cursor, limit } = query;
    return storage.forServer(tenantId, async (_, server) => {
      const page = await server.panel.conversations(
        {
          ...(status === undefined ? {} : { status }),
          ...(outcome === undefined ? {} : { outcome }),
          ...(channel === undefined ? {} : { channel }),
          ...(period === undefined ? {} : { since: sinceDays(clock.now(), period) }),
          ...(search === undefined ? {} : { search }),
        },
        { ...(cursor === undefined ? {} : { cursor }), ...(limit === undefined ? {} : { limit }) },
      );
      const names = await namesOf(server);
      return { ...page, items: page.items.map((item) => (item.takenBy === undefined ? item : { ...item, takenByName: nameOfActor(names, item.takenBy) })) };
    });
  });

  routes.add({ method: "get", path: "/v1/panel/conversations/:id", summary: "One conversation: messages, summary and what the assistant did", door: "staff", answer: answers.conversationDetail }, async (context, { param }) => {
    const { tenantId } = await authorize(runtime, context, "read");
    return storage.forServer(tenantId, async (store, server) => {
      const conversation = await store.conversations.get(param("id"));
      if (conversation === null) throw new AppError("not_found", "There is no such conversation");
      const messages = await server.inbox.messages(conversation.id, 500);
      const steps = await server.panel.steps(conversation.id);
      const takenBy = conversation.status === "human" ? await server.panel.takenBy(conversation.id) : null;
      const unanswered = (await server.panel.unanswered()).filter((one) => one.conversationIds.includes(conversation.id));
      const { items: documents } = await store.documents.list({}, { limit: 200 });
      return {
        conversation,
        takenBy,
        takenByName: takenBy === null ? null : nameOfActor(await namesOf(server), takenBy),
        messages: messages.map(({ id, author, text, citations, createdAt }) => ({ id, author, text, citations, createdAt })),
        unsent: (await server.deliveries.unsent(conversation.id)).map(({ messageId, part, status, reason }) => ({ messageId, part, status, reason: reason ?? null })),
        summary: {
          asked: messages.findLast(({ author, text }) => author === "customer" && text !== "")?.text ?? null,
          actions: steps.filter(({ kind, name }) => kind === "tool" && name !== "search_knowledge").map(({ name, ok, startedAt }) => ({ tool: name, ok, at: startedAt })),
          unanswered: unanswered.map(({ question }) => question),
        },
        documents: documents.filter((one) => one.conversationId === conversation.id).map(({ id, fileName, type, status }) => ({ id, fileName, type, status })),
      };
    });
  });

  routes.add({ method: "get", path: "/v1/panel/approvals", summary: "What waits for somebody of the team to approve, with the exact details", door: "staff", answer: answers.approvalList }, async (context) => {
    const { tenantId } = await authorize(runtime, context, "read");
    return storage.forServer(tenantId, async (_, server) => {
      const { items } = await server.panel.conversations({ needsApproval: true }, { limit: 200 });
      return {
        items: items.flatMap(({ id, channel, customer, pendingApproval }) => (pendingApproval === undefined ? [] : [{ conversationId: id, channel, customer, approval: pendingApproval }])),
      };
    });
  });

  // ---------------------------------------------------------------- knowledge

  routes.add({ method: "get", path: "/v1/panel/knowledge", summary: "The documents that the assistants answer from", door: "staff", answer: answers.sourceList }, async (context) => {
    const { tenantId } = await authorize(runtime, context, "read");
    const sources = await storage.forTenant(tenantId, (store) => allSources(store.knowledge));
    const now = clock.now().toISOString();
    return {
      items: sources.map(({ contentHash: _, ...source }) => ({ ...source, expired: source.validUntil !== undefined && source.validUntil < now })),
      collections: [...new Set(sources.map(({ collection }) => collection))].sort(),
    };
  });

  const ingest = async (tenantId: TenantId, input: Parameters<typeof knowledge.ingest>[1]) => {
    const { id, title, status, version } = await knowledge.ingest(tenantId, input);
    return { id, title, status, version };
  };

  routes.add({ method: "post", path: "/v1/panel/knowledge", summary: "Uploads a document. It answers once it is read", door: "staff", body: uploadBody, answer: answers.source, status: 202 }, async (context, { body }) => {
    const { tenantId } = await authorize(runtime, context, "admin");
    const { content, validUntil, ...rest } = body;
    return ingest(tenantId, { ...rest, content: new Uint8Array(Buffer.from(content, "base64")), ...(validUntil === undefined ? {} : { validUntil }) });
  });

  routes.add({ method: "delete", path: "/v1/panel/knowledge/:id", summary: "Removes a document from the knowledge", door: "staff", status: 204 }, async (context, { param }) => {
    const { tenantId, actor } = await authorize(runtime, context, "admin");
    await knowledge.remove(tenantId, param("id"));
    runtime.logger.info("A document of the knowledge was removed", { tenantId, documentId: param("id"), actor });
  });

  routes.add({ method: "post", path: "/v1/panel/knowledge/search", summary: "What the assistant would find for a question", door: "staff", body: searchBody, answer: answers.searchResult }, async (context, { body }) => {
    const { tenantId } = await authorize(runtime, context, "write");
    const collections = body.collections ?? (await storage.forTenant(tenantId, async (store) => [...new Set((await allSources(store.knowledge)).map(({ collection }) => collection))]));
    const { hits, answerable } = await knowledge.search({ tenantId, query: body.query, collections });
    return {
      answerable,
      hits: hits.map(({ citation, score, contradictedBy }) => ({
        title: citation.title,
        locator: citation.locator,
        quote: citation.quote,
        documentId: citation.documentId,
        score,
        outdated: contradictedBy !== undefined,
      })),
    };
  });

  routes.add({ method: "get", path: "/v1/panel/unanswered", summary: "Questions that nobody could answer, grouped, the most asked first", door: "staff", query: unansweredQuery, answer: answers.unansweredList }, async (context, { query }) => {
    const { tenantId } = await authorize(runtime, context, "read");
    const since = query.days === undefined ? undefined : sinceDays(clock.now(), query.days);
    return { items: await storage.forServer(tenantId, (_, server) => server.panel.unanswered(since)) };
  });

  routes.add({ method: "post", path: "/v1/panel/unanswered/answer", summary: "Adds the answer of a question to the knowledge", door: "staff", body: answerBody, answer: answers.source, status: 202 }, async (context, { body }) => {
    const { tenantId } = await authorize(runtime, context, "admin");
    const { topic, question, answer, collection } = body;
    // The title says which question it is, so answering the same one again replaces the answer.
    const source = await ingest(tenantId, {
      collection,
      title: `Answer: ${topicOf(question)}`.slice(0, 200),
      type: "faq",
      content: new TextEncoder().encode(JSON.stringify([{ question, answer }])),
    });
    await storage.forServer(tenantId, (_, server) => server.panel.resolveUnanswered(topic));
    return source;
  });

  routes.add({ method: "post", path: "/v1/panel/unanswered/dismiss", summary: "Takes a question off the list without answering it", door: "staff", body: topicBody, answer: answers.ok }, async (context, { body }) => {
    const { tenantId } = await authorize(runtime, context, "write");
    await storage.forServer(tenantId, (_, server) => server.panel.resolveUnanswered(body.topic));
    return { ok: true };
  });

  // ---------------------------------------------------------------- calls and costs

  routes.add({ method: "get", path: "/v1/panel/calls", summary: "Phone calls, latest first", door: "staff", query: callsQuery, answer: answers.callList }, async (context, { query }) => {
    const { tenantId } = await authorize(runtime, context, "read");
    const { cursor, limit } = query;
    return storage.forServer(tenantId, (_, server) => server.panel.calls({ ...(cursor === undefined ? {} : { cursor }), ...(limit === undefined ? {} : { limit }) }));
  });

  routes.add({ method: "get", path: "/v1/panel/calls/:id", summary: "One call: what was said and done, in order", door: "staff", answer: answers.callDetail }, async (context, { param }) => {
    const { tenantId } = await authorize(runtime, context, "read");
    const call = await storage.calls.get(tenantId, param("id"));
    if (call === null) throw new AppError("not_found", "There is no such call");
    const { callId, conversationId, from, to, language, startedAt, requests, ended, report } = call;
    const seconds = (at: string): number => Math.max(0, (Date.parse(at) - Date.parse(startedAt)) / 1000);
    const said = (ended?.transcript ?? []).map(({ speaker, text, atSeconds }) => ({ kind: "said" as const, atSeconds, speaker, text }));
    const done = requests.map(({ tool, input, at, result }) => {
      const status = result?.report.status;
      const outcome =
        status === undefined ? ("running" as const) : status === "done" || status === "handed_off" ? status : status === "needs_yes" || status === "needs_staff" ? ("waiting" as const) : ("not_done" as const);
      return { kind: "action" as const, atSeconds: seconds(at), tool, input, outcome, detail: result?.report.description ?? result?.report.text ?? "" };
    });
    return {
      callId,
      conversationId,
      from,
      to,
      language,
      startedAt,
      durationSeconds: ended?.durationSeconds ?? null,
      endedBy: ended?.endedBy ?? null,
      report: report ?? null,
      timeline: [...said, ...done].sort((a, b) => a.atSeconds - b.atSeconds),
    };
  });

  routes.add({ method: "get", path: "/v1/panel/costs", summary: "What was spent, by day, agent and channel, and the cap", door: "staff", query: periodQuery, answer: answers.costReport }, async (context, { query }) => {
    const { tenantId } = await authorize(runtime, context, "read");
    const since = sinceDays(clock.now(), query.days);
    const lines = await storage.forServer(tenantId, (_, server) => server.panel.costs(since));
    return { since, totalUsd: lines.reduce((total, { costUsd }) => total + costUsd, 0), lines, budget: await budgetOf(runtime, tenantId) };
  });
}
