/**
 * What the panel routes answer. The API description is written from these, and the panel takes its types from that
 * description. Strict: a field that is not here, such as the hash of a password, fails the tests instead of leaking.
 */
import { z } from "zod";

const object = z.strictObject;
const text = z.string();
const when = z.string();
const count = z.int();
const usd = z.number();

export const ROLES = ["owner", "agent", "viewer"] as const;
export const role = z.enum(ROLES);
export const language = z.enum(["en", "es"]);
export const channel = z.enum(["web", "whatsapp", "telegram", "voice", "email"]);
export const conversationStatus = z.enum(["ai", "waiting_human", "human", "closed"]);
export const outcome = z.enum(["ai", "team", "open"]);
export const handoffReason = z.enum(["customer_asked", "not_in_knowledge", "sensitive_topic", "upset_customer", "tool_failed", "limit_reached"]);

export const ok = object({ ok: z.literal(true) });

export const me = object({
  business: text,
  businessName: text,
  actor: text,
  name: text,
  email: text,
  role: role.nullable(),
  csrfToken: text.nullable(),
  permissions: z.array(z.enum(["read", "write", "approve", "admin"])),
});

const scope = z.enum(["read", "write", "approve"]);
export const apiKeys = object({ keys: z.array(object({ id: text, name: text, scopes: z.array(scope), createdAt: when, revokedAt: when.nullable() })) });
export const newApiKey = object({ id: text, key: text });

export const accountList = object({
  connections: z.array(object({ provider: text, status: z.enum(["active", "expired", "disconnected"]), problem: text.optional(), since: when.optional() })),
});
export const connectionStart = object({ url: text });
export const connectionFinish = object({ provider: text });

export const demoAccounts = object({ accounts: z.array(object({ business: text, businessName: text, email: text, password: text, role })) });

export const overview = object({
  since: when,
  totals: object({ conversations: count, resolvedByAi: count, passedToPeople: count, stillOpen: count, unansweredQuestions: count, costUsd: usd }),
  days: z.array(object({ day: text, resolvedByAi: count, passedToPeople: count, stillOpen: count, costUsd: usd })),
  waiting: object({ conversations: count, approvals: count, documents: count }),
  budget: object({ dailyBudgetUsd: usd, alertShare: z.number(), spentTodayUsd: usd }),
});

const approval = object({
  id: text,
  tool: text,
  by: z.enum(["customer", "staff"]),
  description: text,
  input: z.unknown(),
  expiresAt: when,
});

const customer = object({ channelUserId: text, name: text.optional(), email: text.optional(), phone: text.optional() });

const conversation = object({
  id: text,
  channel,
  agentId: text,
  agentVersion: count,
  customer,
  language,
  status: conversationStatus,
  handoffReason: handoffReason.optional(),
  pendingApproval: approval.optional(),
  createdAt: when,
  lastMessageAt: when,
});

export const conversationList = object({
  items: z.array(conversation.extend({ outcome, preview: text, takenBy: text.optional(), takenByName: text.optional(), unanswered: count })),
  nextCursor: text.optional(),
});

const citation = object({ number: count, documentId: text, title: text, locator: text, quote: text });
const message = object({
  id: text,
  author: z.enum(["customer", "agent", "staff", "system"]),
  text,
  citations: z.array(citation),
  createdAt: when,
});

export const conversationDetail = object({
  conversation,
  takenBy: text.nullable(),
  takenByName: text.nullable(),
  messages: z.array(message),
  unsent: z.array(object({ messageId: text, part: count, status: text, reason: text.nullable() })),
  summary: object({
    asked: text.nullable(),
    actions: z.array(object({ tool: text, ok: z.boolean(), at: when })),
    unanswered: z.array(text),
  }),
  documents: z.array(object({ id: text, fileName: text, type: text, status: text })),
});

export const approvalList = object({
  items: z.array(object({ conversationId: text, channel, customer, approval })),
});

export const sourceList = object({
  items: z.array(
    object({
      id: text,
      collection: text,
      title: text,
      type: z.enum(["pdf", "docx", "markdown", "html", "text", "csv", "faq"]),
      version: count,
      liveVersion: count.optional(),
      status: z.enum(["queued", "processing", "ready", "failed"]),
      error: text.optional(),
      warnings: z.array(text).optional(),
      updatedAt: when,
      validUntil: when.optional(),
      expired: z.boolean(),
    }),
  ),
  collections: z.array(text),
});

export const source = object({ id: text, title: text, status: z.enum(["queued", "processing", "ready", "failed"]), version: count });

export const searchResult = object({
  answerable: z.boolean(),
  hits: z.array(object({ title: text, locator: text, quote: text, score: z.number(), documentId: text, outdated: z.boolean() })),
});

export const unansweredList = object({
  items: z.array(object({ topic: text, question: text, times: count, lastAskedAt: when, conversationIds: z.array(text) })),
});

export const costReport = object({
  since: when,
  totalUsd: usd,
  lines: z.array(object({ day: text, agentId: text.optional(), source: z.enum(["web", "whatsapp", "telegram", "voice", "email", "documents", "knowledge", "other"]), costUsd: usd })),
  budget: object({ dailyBudgetUsd: usd, alertShare: z.number(), spentTodayUsd: usd }),
});

export const callList = object({
  items: z.array(object({ callId: text, conversationId: text, from: text, startedAt: when, durationSeconds: z.number().optional(), result: text.optional(), summary: text.optional() })),
  nextCursor: text.optional(),
});

export const callDetail = object({
  callId: text,
  conversationId: text,
  from: text,
  to: text,
  language,
  startedAt: when,
  durationSeconds: z.number().nullable(),
  endedBy: text.nullable(),
  report: object({ result: text, reason: text, summary: text, done: z.array(text), nextSteps: z.array(text), warnings: z.array(text) }).nullable(),
  timeline: z.array(
    z.discriminatedUnion("kind", [
      object({ kind: z.literal("said"), atSeconds: z.number(), speaker: z.enum(["caller", "agent"]), text }),
      object({ kind: z.literal("action"), atSeconds: z.number(), tool: text, input: z.unknown(), outcome: z.enum(["done", "not_done", "waiting", "handed_off", "running"]), detail: text }),
    ]),
  ),
});

export const blueprint = object({
  id: text,
  version: count,
  name: text,
  purpose: text,
  instructions: text,
  tone: text,
  languages: z.array(language),
  tools: z.array(text),
  collections: z.array(text),
  limits: object({ maxSteps: count, maxToolCalls: count, maxCostUsd: usd, timeoutMs: count }),
  handoff: object({ maxUnanswered: count, sensitiveTopics: z.array(text), message: object({ en: text, es: text }) }),
  greeting: object({ en: text, es: text }),
});

const version = object({ version: count, createdAt: when, blueprint });

export const agentList = object({
  items: z.array(version),
  tools: z.array(object({ name: text, description: text, effect: z.enum(["read", "write", "external"]), approval: z.enum(["none", "customer", "staff"]) })),
  collections: z.array(text),
});

export const versionList = object({ items: z.array(version), canEvaluate: z.boolean() });

export const published = object({ version: count });

export const tryResult = object({
  text,
  citations: z.array(citation),
  tools: z.array(object({ name: text, ok: z.boolean(), simulated: z.boolean() })),
  handoff: handoffReason.nullable(),
  approval: text.nullable(),
  costUsd: usd,
});

const caseResult = object({ id: text, passed: z.boolean(), problems: z.array(text) });

export const evaluation = object({
  cases: count,
  /** Of the published version. */
  before: object({ passed: count, failed: z.array(caseResult) }),
  /** Of the draft. */
  after: object({ passed: count, failed: z.array(caseResult) }),
  worse: z.array(caseResult),
  better: z.array(text),
  notRun: count,
  model: text,
});

export const settings = object({
  business: object({ name: text, retentionDays: count.nullable(), dailyBudgetUsd: usd, alertShare: z.number() }),
  team: z.array(object({ id: text, name: text, email: text, role, isMe: z.boolean() })),
  keys: z.array(object({ id: text, name: text, scopes: z.array(text), createdAt: when, revokedAt: when.nullable() })),
  widgets: z.array(object({ id: text, key: text, agentId: text, allowedOrigins: z.array(text) })),
  channels: z.array(object({ id: text, channel: z.enum(["whatsapp", "telegram"]), agentId: text, path: text })),
  agents: z.array(object({ id: text, name: text })),
});

export const newMember = object({ id: text, password: text });
export const newPassword = object({ password: text });
export const newKey = object({ id: text, key: text });
export const newId = object({ id: text });
export const newChannel = object({ id: text, path: text });

const field = object({
  value: z.unknown(),
  confidence: z.enum(["high", "review"]),
  evidence: object({ page: count, quote: text }).optional(),
  issue: text.optional(),
});

export const document = z.strictObject({
  id: text,
  conversationId: text.optional(),
  fileName: text,
  type: text,
  status: z.enum(["received", "processing", "needs_review", "duplicate", "approved", "exported", "rejected", "failed"]),
  fields: z.record(text, field),
  failedRules: z.array(object({ id: text, message: text })),
  corrections: z.array(object({ field: text, from: z.unknown(), to: z.unknown(), by: text, at: when })),
  createdAt: when,
  pages: object({ from: count, to: count }).optional(),
  warnings: z.array(text).optional(),
  duplicateKey: text.optional(),
  duplicateOf: text.optional(),
  derived: z.record(text, text).optional(),
  revision: count.optional(),
  decision: object({ action: z.enum(["approved", "rejected"]), by: text, at: when, note: text.optional() }).optional(),
  exports: z.record(text, text).optional(),
});

export const documentList = object({ items: z.array(document), nextCursor: text.optional() });

export const documentTypes = object({
  items: z.array(
    object({
      type: text,
      description: text,
      fields: z.array(object({ name: text, kind: text, columns: z.array(object({ name: text, kind: text })).optional() })),
    }),
  ),
});
