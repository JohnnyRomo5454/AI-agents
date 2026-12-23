import { readFileSync } from "node:fs";
import type { EmbeddingProvider, TenantId } from "@ai-agents/contracts";
import { Alerts, createLogger, ManualClock, sequentialIds, type ModelPrices } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { migrate, openPglite, PostgresJobWorker, PostgresStorage } from "@ai-agents/storage";
import { z } from "zod";
import { Knowledge, type Tunings } from "../src/index.ts";

/** Bright Home, with its documents loaded in a database in memory. For the demo, the score and the tests. */

const HOME = new URL("../../../scenarios/bright-home/", import.meta.url);
const readJson = (name: string): unknown => JSON.parse(readFileSync(new URL(name, HOME), "utf8"));

const documentSchema = z.strictObject({
  file: z.string(),
  title: z.string(),
  collection: z.string(),
  type: z.enum(["pdf", "docx", "markdown", "html", "text", "csv", "faq"]),
  uploadedAt: z.iso.datetime(),
  validUntil: z.iso.datetime().optional(),
  /** What the document is there to prove. */
  trap: z.string().optional(),
});

const questionSchema = z.strictObject({
  id: z.string(),
  language: z.enum(["en", "es"]),
  question: z.string(),
  context: z.array(z.string()).optional(),
  /** Titles where the answer is. None: the documents do not have it. */
  documents: z.array(z.string()),
  /** Texts that the right fragment has. */
  expect: z.array(z.string()).optional(),
});
export type Question = z.infer<typeof questionSchema>;

export const documents = z.array(documentSchema).parse(readJson("documents.json"));
export const questions = z.array(questionSchema).parse(readJson("questions.json"));
export const contentOf = (file: string): Uint8Array => new Uint8Array(readFileSync(new URL(`documents/${file}`, HOME)));

/** Invented, as the model is. */
const mock = new MockEmbeddings();
export const prices: ModelPrices = { [mock.model]: { input: 0.02, cachedInput: 0.02, output: 0 } };
export const tunings = readJson("search-tuning.json") as Tunings;

/** When the questions are asked: after the old price list expired. */
export const TODAY = "2026-03-02T15:00:00Z";
export const COLLECTIONS = ["public"];

export async function openBrightHome(options: { embeddings?: EmbeddingProvider; prices?: ModelPrices; tunings?: Tunings; log?: (line: string) => void } = {}) {
  const clock = new ManualClock("2024-01-01T00:00:00Z");
  const goTo = (time: string): void => clock.advance(new Date(time).getTime() - clock.now().getTime());
  const logger = createLogger({ level: "warn", sink: options.log ?? (() => undefined) });
  const db = await openPglite();
  await migrate(db);
  const storage = new PostgresStorage({ db, clock, ids: sequentialIds(), logger, catalog: { tools: ["search_knowledge"] } });
  const tenantId = "bright-home" as TenantId;
  await storage.saveTenant(tenantId, { name: "Bright Home", dailyBudgetUsd: 5, retentionDays: 90 });

  const knowledge = new Knowledge({
    storage,
    embeddings: [options.embeddings ?? mock],
    tunings: options.tunings ?? tunings,
    prices: options.prices ?? prices,
    reserveBudget: storage.reserveBudget,
    clock,
    logger,
  });
  const worker = new PostgresJobWorker({ storage, clock, logger, alerts: new Alerts({ channels: [], clock }), random: () => 0.5 });
  knowledge.handleJobs(worker);

  for (const { file, title, collection, type, uploadedAt, validUntil } of documents) {
    goTo(uploadedAt);
    await knowledge.ingest(tenantId, { collection, title, type, content: contentOf(file), ...(validUntil === undefined ? {} : { validUntil }) });
  }
  await worker.runDue();
  goTo(TODAY);
  return { db, clock, logger, storage, tenantId, knowledge, worker };
}
