import { readFileSync } from "node:fs";
import { env } from "node:process";
import type { EmbeddingProvider, TenantId } from "@ai-agents/contracts";
import { Alerts, createLogger, ManualClock, sequentialIds, type ModelPrices } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { migrate, openPglite, PostgresJobWorker, PostgresStorage } from "@ai-agents/storage";
import { z } from "zod";
import { Knowledge, type Tunings } from "../src/index.ts";
import { loadScenario } from "../src/testing/index.ts";

/** A business with its documents loaded in a database in memory. For the demo, the score and the tests. */

/** Another folder of `scenarios` with the same files: the documents and the questions of a client. */
export const SCENARIO = env.SCENARIO ?? "bright-home";
const scenario = loadScenario(SCENARIO);
export const { folder: HOME, documents, contentOf, tunings } = scenario;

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

export const questions = z.array(questionSchema).parse(JSON.parse(readFileSync(new URL("questions.json", HOME), "utf8")));

/** To measure a real model, change it here, with its price. This one is a mock, and its price is invented. */
export const embeddings: EmbeddingProvider = new MockEmbeddings();
const prices: ModelPrices = { [embeddings.model]: { input: 0.02, cachedInput: 0.02, output: 0 } };

const DAY = 24 * 60 * 60_000;
/** The questions are asked the day after the last document arrived. */
const lastUpload = Math.max(...documents.map(({ uploadedAt }) => Date.parse(uploadedAt)));
const TODAY = new Date(lastUpload + DAY).toISOString();
export const COLLECTIONS = ["public"];

export async function openBrightHome(options: { tunings?: Tunings } = {}) {
  const clock = new ManualClock("2024-01-01T00:00:00Z");
  const goTo = (time: string): void => clock.advance(new Date(time).getTime() - clock.now().getTime());
  const logger = createLogger({ level: "warn", sink: () => undefined });
  const db = await openPglite();
  await migrate(db);
  const storage = new PostgresStorage({ db, clock, ids: sequentialIds(), logger, catalog: { tools: ["search_knowledge"] } });
  const tenantId = "bright-home" as TenantId;
  await storage.saveTenant(tenantId, { name: "Bright Home", dailyBudgetUsd: 5, retentionDays: 90 });

  const knowledge = new Knowledge({
    storage,
    embeddings: [embeddings],
    tunings: options.tunings ?? tunings,
    prices,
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
