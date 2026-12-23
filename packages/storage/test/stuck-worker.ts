/** A worker that takes a job and never ends it, for the test that kills this process. */
import { Alerts, createLogger, randomIds, sleep, systemClock } from "@ai-agents/core";
import { PostgresJobWorker, PostgresStorage, openPostgres } from "../src/index.ts";

const logger = createLogger({ level: "error" });
const db = await openPostgres({ url: process.argv[2] ?? "", logger });
const storage = new PostgresStorage({ db, clock: systemClock, ids: randomIds, logger, catalog: { tools: [] } });
const worker = new PostgresJobWorker({ storage, clock: systemClock, logger, alerts: new Alerts({ channels: [] }), leaseMs: 1000 });
worker.on("answer", async () => {
  console.log("working");
  await sleep(60_000);
});
worker.start();
