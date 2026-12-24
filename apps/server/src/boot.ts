/** What the programs of this app share to start: the database and the pieces on top of it. */
import { googleProvider, quickbooksProvider, type OAuthProvider } from "@ai-agents/connectors";
import { Alerts, createLogger, randomIds, systemClock, type AlertChannel, type Logger } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { migrate, openPglite, openPostgres, type Database } from "@ai-agents/storage";
import type { Config } from "./config.ts";
import { assemble, type Assembly } from "./create.ts";
import type { DemoBusiness } from "./demo/seed.ts";
import { chooseModels } from "./models.ts";
import { randomToken } from "./secrets.ts";

/** Until there is a panel to read them in, alerts go to the log. */
const toLog = (logger: Logger): AlertChannel => ({
  name: "log",
  send: async ({ tenantId, level, title, message }) => logger.warn(`Alert (${level}): ${title}. ${message}`, tenantId === undefined ? {} : { tenantId }),
});

/** The providers whose app is configured. */
function providersOf(config: Config): OAuthProvider[] {
  const app = (id: string | undefined, secret: string | undefined, make: typeof googleProvider): OAuthProvider[] =>
    id === undefined || secret === undefined ? [] : [make({ clientId: id, clientSecret: secret })];
  return [...app(config.GOOGLE_CLIENT_ID, config.GOOGLE_CLIENT_SECRET, googleProvider), ...app(config.INTUIT_CLIENT_ID, config.INTUIT_CLIENT_SECRET, quickbooksProvider)];
}

export interface Booted {
  db: Database;
  assembly: Assembly;
  logger: Logger;
}

export async function boot(config: Config, business: DemoBusiness): Promise<Booted> {
  const secrets = [config.SERVER_SECRET, config.DATABASE_URL, config.ANTHROPIC_API_KEY, config.OPENAI_API_KEY, config.GEMINI_API_KEY, config.GOOGLE_CLIENT_SECRET, config.INTUIT_CLIENT_SECRET];
  const logger = createLogger({ level: config.LOG_LEVEL, secrets: secrets.filter((one) => one !== undefined) });
  const db = config.DATABASE_URL === undefined ? await openPglite() : await openPostgres({ url: config.DATABASE_URL, logger, max: config.DATABASE_POOL });
  const applied = await migrate(db);
  if (applied.length > 0) logger.info(`Migrations applied: ${applied.join(", ")}`);
  const isDemo = config.DATABASE_URL === undefined;
  const { model, expectedModel, prices, reader } = chooseModels(config, business, logger);
  const documents = business.reader?.();
  const providers = providersOf(config);
  const assembly = assemble({
    ...(config.PUBLIC_URL === undefined || providers.length === 0 ? {} : { connections: { providers, redirectUri: new URL("/panel/connected", config.PUBLIC_URL).href } }),
    db,
    model,
    expectedModel,
    prices,
    embeddings: new MockEmbeddings(),
    tunings: business.tunings,
    tools: business.tools,
    ...(documents === undefined ? {} : { documents: reader === undefined ? documents : { ...documents, model: reader } }),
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
