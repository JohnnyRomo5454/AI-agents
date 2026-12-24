/** The real search over the documents of Bright Home, in a database in memory. For the evals, the tests and the demo. */
import { Alerts, createLogger, ManualClock, sequentialIds } from "@ai-agents/core";
import { Knowledge } from "@ai-agents/knowledge";
import { MockEmbeddings } from "@ai-agents/models";
import { migrate, openPglite, PostgresJobWorker, PostgresStorage } from "@ai-agents/storage";
import { BRIGHT_HOME, brightHomeContent, brightHomeDocuments, brightHomePrices, brightHomeTunings } from "../bright-home/index.ts";
import { SUPPORT_TOOLS } from "../tools.ts";

export async function openBrightHome() {
  const clock = new ManualClock("2024-01-01T00:00:00Z");
  const goTo = (time: string): void => clock.advance(new Date(time).getTime() - clock.now().getTime());
  const logger = createLogger({ level: "error", sink: () => undefined });
  const db = await openPglite();
  await migrate(db);
  const storage = new PostgresStorage({ db, clock, ids: sequentialIds(), logger, catalog: { tools: [...SUPPORT_TOOLS] } });
  await storage.saveTenant(BRIGHT_HOME, { name: "Bright Home", dailyBudgetUsd: 5, retentionDays: 90 });
  const knowledge = new Knowledge({ storage, embeddings: [new MockEmbeddings()], tunings: brightHomeTunings, prices: brightHomePrices, reserveBudget: storage.reserveBudget, clock, logger });
  const worker = new PostgresJobWorker({ storage, clock, logger, alerts: new Alerts({ channels: [], clock }) });
  knowledge.handleJobs(worker);
  for (const { file, title, collection, type, uploadedAt, validUntil } of brightHomeDocuments) {
    goTo(uploadedAt);
    await knowledge.ingest(BRIGHT_HOME, { collection, title, type, content: brightHomeContent(file), ...(validUntil === undefined ? {} : { validUntil }) });
  }
  await worker.runDue();
  goTo("2026-07-20T15:00:00Z");
  return { knowledge, storage, clock, logger, close: () => db.close() };
}
