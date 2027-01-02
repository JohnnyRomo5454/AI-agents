/** What the programs of this app share to start: the database and the pieces on top of it. */
import { TelegramMessenger } from "@ai-agents/channels";
import { googleProvider, quickbooksProvider, type OAuthProvider } from "@ai-agents/connectors";
import { AppError } from "@ai-agents/contracts";
import { Alerts, createLogger, randomIds, systemClock, type AlertChannel, type Logger } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { migrate, openPglite, openPostgres, type Database } from "@ai-agents/storage";
import type { Config } from "./config.ts";
import { assemble, type Assembly } from "./create.ts";
import type { DemoBusiness } from "./demo/seed.ts";
import { chooseModels } from "./models.ts";
import { readBusinesses, type BusinessFolder } from "./phone/folder.ts";
import { whisperListener } from "./readers.ts";
import { randomToken } from "./secrets.ts";

/** Until there is a panel to read them in, alerts go to the log. */
const toLog = (logger: Logger): AlertChannel => ({
  name: "log",
  send: async ({ tenantId, level, title, message }) => logger.warn(`Alert (${level}): ${title}. ${message}`, tenantId === undefined ? {} : { tenantId }),
});

/** The same thing, said again in this time, only goes to the log: a provider that is down fails with every job. */
const SAME_ALERT_MS = 30 * 60_000;

/** For whoever runs the server. */
function toOperator(botToken: string, chatId: string): AlertChannel {
  const messenger = new TelegramMessenger({ botToken, clock: systemClock });
  const said = new Map<string, number>();
  return {
    name: "telegram",
    send: async ({ tenantId = "server", level, title, message, at }) => {
      const now = Date.parse(at);
      const key = `${tenantId} ${title} ${message}`;
      if (level === "info" || now - (said.get(key) ?? 0) < SAME_ALERT_MS) return;
      for (const [one, moment] of said) if (now - moment >= SAME_ALERT_MS) said.delete(one);
      said.set(key, now);
      await messenger.send({ to: chatId, text: `${title}\n\n${tenantId}: ${message}`, idempotencyKey: key });
    },
  };
}

/** The businesses whose phone is answered here, once everything that they need is there. */
async function phonesOf({ BUSINESSES_DIR: folder, PUBLIC_URL: url }: Config): Promise<BusinessFolder[] | undefined> {
  if (folder === undefined) return undefined;
  const businesses = await readBusinesses(folder);
  const texting = businesses.find(({ file: { texts } }) => texts !== undefined && "sms" in texts.by);
  if (texting !== undefined && url === undefined) throw new AppError("invalid_input", `Configuration: PUBLIC_URL is missing. ${texting.id} sends texts, and without it nobody can check that their answers come from Twilio`);
  return businesses;
}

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

/** `answersPhones` is only for who answers calls: a file of a business that is wrong is no reason to leave the commands of the administrator without working. */
export async function boot(config: Config, business: DemoBusiness, { answersPhones = false } = {}): Promise<Booted> {
  const businesses = answersPhones ? await phonesOf(config) : undefined;
  const secrets = [
    ...[config.SERVER_SECRET, config.DATABASE_URL, config.ANTHROPIC_API_KEY, config.OPENAI_API_KEY, config.GEMINI_API_KEY, config.GOOGLE_CLIENT_SECRET, config.INTUIT_CLIENT_SECRET, config.OPERATOR_TELEGRAM_BOT_TOKEN],
    ...(businesses ?? []).flatMap(({ keys }) => Object.values(keys)),
  ];
  const logger = createLogger({ level: config.LOG_LEVEL, secrets: secrets.filter((one) => one !== undefined) });
  const db = config.DATABASE_URL === undefined ? await openPglite() : await openPostgres({ url: config.DATABASE_URL, logger, max: config.DATABASE_POOL });
  const applied = await migrate(db);
  if (applied.length > 0) logger.info(`Migrations applied: ${applied.join(", ")}`);
  const isDemo = config.DATABASE_URL === undefined;
  const { model, expectedModel, prices, reader } = chooseModels(config, business, logger);
  const documents = business.reader?.();
  const providers = providersOf(config);
  const { OPERATOR_TELEGRAM_BOT_TOKEN: botToken, OPERATOR_TELEGRAM_CHAT_ID: chatId } = config;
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
    ...(config.TRANSCRIBER_URL === undefined ? {} : { listen: whisperListener(config.TRANSCRIBER_URL) }),
    ...(reader === undefined ? {} : { sees: reader }),
    clock: systemClock,
    ids: randomIds,
    logger,
    alerts: new Alerts({ channels: [toLog(logger), ...(botToken === undefined || chatId === undefined ? [] : [toOperator(botToken, chatId)])], logger }),
    serverSecret: config.SERVER_SECRET ?? randomToken(),
    ...(businesses === undefined ? {} : { phones: { businesses } }),
    settings: { trustProxy: config.TRUST_PROXY, secureCookies: config.SECURE_COOKIES ?? !isDemo, ...(config.PUBLIC_URL === undefined ? {} : { publicUrl: new URL(config.PUBLIC_URL).origin }) },
  });
  return { db, assembly, logger };
}
