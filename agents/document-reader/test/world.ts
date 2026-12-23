/* The reader as the server runs it: documents in Postgres, steps in its queue, approved ones in files. */
import { mkdtemp, readFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DocumentSink, ModelProvider, ProcessedDocument, TenantId } from "@ai-agents/contracts";
import { Alerts, createLogger, ManualClock, MockAlertChannel, sequentialIds, sleep } from "@ai-agents/core";
import { DocumentProcess, DocumentReview, fileSink, type DocumentPolicy, type DocumentType, type Extraction } from "@ai-agents/documents";
import { createGuards } from "@ai-agents/guards";
import { PostgresJobWorker, PostgresStorage } from "@ai-agents/storage";
import { openTestDatabase, type TestDatabase } from "@ai-agents/storage/testing";
import { afterAll, beforeAll, vi } from "vitest";
import { definitions as known } from "../definitions/index.ts";
import { mockReader } from "../mock/reader.ts";
import { POLICY, PRICES } from "../run.ts";

// Runners of continuous integration are slow.
vi.setConfig({ testTimeout: 60_000 });

export interface WorldOptions {
  model?: ModelProvider;
  change?: (reading: Extraction) => Extraction;
  policy?: DocumentPolicy;
  sinks?: (files: DocumentSink[]) => DocumentSink[];
  definitions?: readonly DocumentType[];
  budgetUsd?: number;
}

export function useWorld() {
  const logs: string[] = [];
  const logger = createLogger({ level: "debug", sink: (line) => logs.push(line), secrets: [] });
  let database: TestDatabase;
  let folder: string;
  let count = 0;

  beforeAll(async () => {
    database = await openTestDatabase(process.env.DATABASE_URL, logger);
    folder = await mkdtemp(join(tmpdir(), "documents-"));
  }, 120_000);
  afterAll(async () => {
    await database.close();
    await rm(folder, { recursive: true, force: true });
  });

  const admin = <Row>(text: string, params: unknown[] = []): Promise<Row[]> => database.db.transaction(async (sql) => (await sql.query<Row>(text, params)).rows);

  return async function world(options: WorldOptions = {}) {
    const tenantId = `business-${++count}` as TenantId;
    const clock = new ManualClock("2026-05-01T15:00:00.000Z");
    const ids = sequentialIds();
    // Ids of jobs are by tenant, and every world has its own.
    const storage = new PostgresStorage({ db: database.db, clock, ids, logger, catalog: { tools: [] } });
    await storage.saveTenant(tenantId, { name: "Bright Home", dailyBudgetUsd: options.budgetUsd ?? 100, retentionDays: null });
    // Workers take the jobs of every business, so what earlier tests left must not be taken by this one.
    await admin("delete from jobs");

    const files = [fileSink(folder, "csv", known), fileSink(folder, "json", known)];
    const sinks = options.sinks?.(files) ?? files;
    const definitions = options.definitions ?? known;
    const guards = createGuards();
    const reader = new DocumentProcess({
      definitions,
      store: storage.documents,
      model: options.model ?? mockReader(definitions, options.change),
      prices: PRICES,
      expectedModel: "mock-1",
      reserveBudget: storage.reserveBudgetUpTo(0.7),
      addCost: (tenant, entry) => storage.forTenant(tenant, (store) => store.costs.add(entry)),
      policy: () => options.policy ?? POLICY,
      sinks: () => sinks,
      signalsIn: (text) => guards.signalsIn(text),
      clock,
      logger,
    });
    const alerts = new MockAlertChannel();
    const newWorker = (concurrency = 1): PostgresJobWorker => {
      const worker = new PostgresJobWorker({ storage, clock, logger, alerts: new Alerts({ channels: [alerts], clock }), random: () => 1, pollMs: 2, retryDelayMs: 1000, concurrency });
      reader.handleJobs(worker);
      return worker;
    };
    const pending = async (): Promise<number> => (await admin("select 1 from jobs where type like 'documents.%' and (status = 'running' or (status = 'queued' and run_at <= $1))", [clock.now().toISOString()])).length;

    /** Runs every step that can run, also the retries of what fails. */
    const drain = async (): Promise<void> => {
      const worker = newWorker();
      worker.start();
      try {
        for (let tries = 0; tries < 20_000; tries++) {
          if ((await pending()) === 0) {
            const later = await admin<{ run_at: Date }>("select run_at from jobs where status = 'queued' and run_at < $1 order by run_at limit 1", [new Date(clock.now().getTime() + 120_000).toISOString()]);
            if (later.length === 0) return;
            clock.advance(60_000);
          }
          await sleep(2);
        }
        throw new Error("The queue never emptied");
      } finally {
        await worker.stop();
      }
    };

    const send = async (files: { name: string; content: Uint8Array }[], conversationId?: string) => reader.receive(tenantId, { files, ...(conversationId === undefined ? {} : { conversationId }) });
    const all = async (): Promise<ProcessedDocument[]> => (await storage.documents.list(tenantId, {}, { limit: 200 })).items;
    const get = async (id: string): Promise<ProcessedDocument> => {
      const record = await storage.documents.get(tenantId, id);
      if (record === null) throw new Error("There is no such document");
      return record.document;
    };
    /** Sends one PDF, runs everything, and gives the document. */
    const process1 = async (content: Uint8Array, name = "file.pdf"): Promise<ProcessedDocument> => {
      const { document } = await send([{ name, content }]);
      await drain();
      return get(document.id);
    };
    const exported = async (): Promise<string[]> => (await readdir(join(folder, tenantId)).catch(() => [])).sort();
    const readExport = (name: string): Promise<string> => readFile(join(folder, tenantId, name), "utf8");

    return { tenantId, clock, storage, reader, review: new DocumentReview(reader), send, drain, get, all, process: process1, exported, readExport, newWorker, alerts, logs, admin };
  };
}
