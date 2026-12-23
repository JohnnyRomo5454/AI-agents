import type { EmbeddingProvider, SourceDocument, TenantId } from "@ai-agents/contracts";
import { Alerts, createLogger, ManualClock, MockAlertChannel, sequentialIds } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { PostgresJobWorker, PostgresStorage } from "@ai-agents/storage";
import { openTestDatabase, type TestDatabase } from "@ai-agents/storage/testing";
import { afterAll, beforeAll } from "vitest";
import { Knowledge, type KnowledgeOptions, type Tunings } from "../src/index.ts";

export const START = "2026-03-02T15:00:00.000Z";
export const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Counts what is sent, which is what is paid. */
export class CountingEmbeddings extends MockEmbeddings {
  readonly sent: string[] = [];
  /** Runs before each answer: to fail, or to do something in the middle. */
  before: ((texts: readonly string[]) => Promise<void> | void) | undefined;

  override async embed(texts: readonly string[], purpose: "document" | "query") {
    await this.before?.(texts);
    if (purpose === "document") this.sent.push(...texts);
    return super.embed(texts, purpose);
  }
}

const TUNING = { unrelated: 0.05, related: 0.4, vectorWeight: 0.4, threshold: 0.4 };
export const tunings: Tunings = { "mock-ngrams-256": TUNING, "mock-ngrams-128": TUNING };
export const prices = Object.fromEntries(Object.keys(tunings).map((model) => [model, { input: 1, cachedInput: 1, output: 0 }]));

/** One database per file, and new tenants in every test. */
export function useKnowledge() {
  const clock = new ManualClock(START);
  const ids = sequentialIds();
  const logs: string[] = [];
  const logger = createLogger({ level: "debug", sink: (line) => logs.push(line), secrets: [] });
  let database: TestDatabase | undefined;
  let storage: PostgresStorage | undefined;

  beforeAll(async () => {
    database = await openTestDatabase(process.env.DATABASE_URL, logger);
    storage = new PostgresStorage({ db: database.db, clock, ids, logger, catalog: { tools: ["search_knowledge"] } });
  }, 60_000);
  afterAll(() => database?.close());

  const opened = (): PostgresStorage => {
    if (storage === undefined) throw new Error("The storage is not ready yet");
    return storage;
  };

  return {
    clock,
    ids,
    logs,
    logger,
    get storage() {
      return opened();
    },
    newTenant: async (dailyBudgetUsd = 1): Promise<TenantId> => {
      const tenantId = ids("tenant") as TenantId;
      await opened().saveTenant(tenantId, { name: "Bright Home", dailyBudgetUsd, retentionDays: null });
      return tenantId;
    },
    /** A knowledge base with its worker. Several can share a tenant, as two servers do. */
    open: (options: Partial<KnowledgeOptions> & { embeddings?: readonly [EmbeddingProvider, ...EmbeddingProvider[]] } = {}) => {
      const embeddings = new CountingEmbeddings();
      const channel = new MockAlertChannel();
      const knowledge = new Knowledge({ storage: opened(), embeddings: [embeddings], tunings, prices, reserveBudget: opened().reserveBudget, clock, logger, ...options });
      const worker = new PostgresJobWorker({ storage: opened(), clock, logger, alerts: new Alerts({ channels: [channel], clock }), random: () => 0 });
      knowledge.handleJobs(worker);

      const get = (tenantId: TenantId, id: string) => opened().forTenant(tenantId, (store) => store.knowledge.get(id));
      return {
        embeddings,
        alerts: channel.sent,
        knowledge,
        worker,
        get,
        /** Uploads it and waits until it is indexed. */
        add: async (tenantId: TenantId, title: string, content: string | Uint8Array, more: { collection?: string; type?: SourceDocument["type"]; validUntil?: string } = {}) => {
          const { id } = await knowledge.ingest(tenantId, { collection: "public", title, type: "markdown", content: typeof content === "string" ? bytes(content) : content, ...more });
          await worker.runDue();
          const document = await get(tenantId, id);
          if (document === null) throw new Error("The document is not there");
          return document;
        },
        search: (tenantId: TenantId, query: string, more: { context?: string[]; collections?: string[]; limit?: number } = {}) =>
          knowledge.search({ tenantId, query, collections: ["public"], ...more }),
      };
    },
  };
}
