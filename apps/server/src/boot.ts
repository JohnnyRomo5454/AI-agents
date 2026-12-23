/** What the programs of this app share to start: the database and the pieces on top of it. */
import { Alerts, createLogger, randomIds, systemClock, type AlertChannel, type Logger } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { migrate, openPglite, openPostgres, type Database } from "@ai-agents/storage";
import type { Config } from "./config.ts";
import { assemble, type Assembly } from "./create.ts";
import type { DemoBusiness } from "./demo/seed.ts";
import { randomToken } from "./secrets.ts";

/** Until there is a panel to read them in, alerts go to the log. */
const toLog = (logger: Logger): AlertChannel => ({
  name: "log",
  send: async ({ tenantId, level, title, message }) => logger.warn(`Alert (${level}): ${title}. ${message}`, tenantId === undefined ? {} : { tenantId }),
});

export interface Booted {
  db: Database;
  assembly: Assembly;
  logger: Logger;
}

export async function boot(config: Config, business: DemoBusiness): Promise<Booted> {
  const logger = createLogger({ level: config.LOG_LEVEL, secrets: [config.SERVER_SECRET ?? "", config.DATABASE_URL ?? ""].filter((one) => one !== "") });
  const db = config.DATABASE_URL === undefined ? await openPglite() : await openPostgres({ url: config.DATABASE_URL, logger });
  const applied = await migrate(db);
  if (applied.length > 0) logger.info(`Migrations applied: ${applied.join(", ")}`);
  const isDemo = config.DATABASE_URL === undefined;
  // Only the mock model exists so far. A real one is added here, with its prices.
  const assembly = assemble({
    db,
    model: business.model(),
    expectedModel: "mock-1",
    prices: business.prices,
    embeddings: new MockEmbeddings(),
    tunings: business.tunings,
    tools: business.tools,
    ...(business.reader === undefined ? {} : { documents: business.reader() }),
    ...(business.evaluations === undefined ? {} : { evaluations: business.evaluations }),
    clock: systemClock,
    ids: randomIds,
    logger,
    alerts: new Alerts({ channels: [toLog(logger)], logger }),
    serverSecret: config.SERVER_SECRET ?? randomToken(),
    settings: { trustProxy: config.TRUST_PROXY, secureCookies: config.SECURE_COOKIES ?? !isDemo },
  });
  return { db, assembly, logger };
}
