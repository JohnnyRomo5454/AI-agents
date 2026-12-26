/** Runs the server, the worker or both, and stops them without cutting anything in the middle. */
import { serve, type ServerType } from "@hono/node-server";
import { toAppError, sleep, type Logger } from "@ai-agents/core";
import type { PostgresJobWorker, PostgresStorage } from "@ai-agents/storage";
import { boot } from "./boot.ts";
import type { Config } from "./config.ts";
import { brightHome } from "./demo/bright-home.ts";
import { seedDemo, type Demo, type DemoBusiness } from "./demo/seed.ts";
import { createApp } from "./http/app.ts";
import { healthApp } from "./http/health.ts";

export interface Running {
  /** Where the server listens. Undefined when this process is only a worker. */
  url?: string;
  /** Where a process with only the worker answers whether it is well. */
  healthUrl?: string;
  /** Only when there is no database: what was created to try it. */
  demo?: Demo;
  stop: () => Promise<void>;
}

/** Open requests have this long to end. */
const CLOSE_MS = 10_000;
/** A conversation that waits this long for a person counts as not attended. */
const UNATTENDED_MS = 10 * 60_000;
/** How often what is too old is deleted. */
const CLEAN_MS = 6 * 60 * 60_000;

/** Keeps the promise of how long data is kept. Several workers can do it at once. */
async function cleanRegularly(storage: PostgresStorage, logger: Logger, stopping: AbortSignal): Promise<void> {
  while (!stopping.aborted) {
    try {
      const cleaned = await storage.cleanUp();
      if (cleaned.conversations + cleaned.documents + cleaned.jobs > 0) logger.info("Old data was deleted", { ...cleaned });
    } catch (error) {
      logger.error("Old data could not be deleted", { error: toAppError(error) });
    }
    await sleep(CLEAN_MS, stopping).catch(() => undefined);
  }
}

async function close(server: ServerType): Promise<void> {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  const late = setTimeout(() => "closeAllConnections" in server && server.closeAllConnections(), CLOSE_MS);
  await closed;
  clearTimeout(late);
}

export interface StartOptions {
  /** Sites, besides the server, where the widget of the demo can be used. */
  origins?: readonly string[];
  /** The built widget. */
  widget?: string;
  /** The built panel, by path inside it. */
  panel?: ReadonlyMap<string, Uint8Array>;
  /** The one of the demo. */
  business?: DemoBusiness;
}

export async function start(config: Config, { origins = [], widget, panel, business = brightHome }: StartOptions = {}): Promise<Running> {
  // Before anything is assembled: what is measured is registered then.
  const exporting =
    config.OTEL_EXPORTER_OTLP_ENDPOINT === undefined ? undefined : (await import("./telemetry/export.ts")).exportTelemetry(config.OTEL_EXPORTER_OTLP_ENDPOINT, `ai-agents-${config.ROLE}`);
  const { db, assembly, logger } = await boot(config, business, { answersPhones: true });
  const { phones } = assembly.runtime;
  await phones?.prepare();
  const closing = new AbortController();
  let worker: PostgresJobWorker | undefined;
  let documentWorker: PostgresJobWorker | undefined;
  let sender: PostgresJobWorker | undefined;
  let server: ServerType | undefined;
  let url: string | undefined;
  let demo: Demo | undefined;

  if (config.ROLE !== "server") {
    worker = assembly.createWorker({ concurrency: config.WORKER_CONCURRENCY });
    documentWorker = assembly.createDocumentWorker();
    sender = assembly.createSendWorker();
  }
  const listen = async (app: { fetch: (request: Request) => Response | Promise<Response> }, port: number): Promise<string> => {
    const listening = await new Promise<number>((resolve, reject) => {
      server = serve({ fetch: app.fetch, port }, (info) => resolve(info.port));
      server.once("error", reject);
    });
    return `http://localhost:${listening}`;
  };
  let healthUrl: string | undefined;
  if (config.ROLE !== "worker") {
    url = await listen(createApp(assembly.runtime, { closing: closing.signal, ...(widget === undefined ? {} : { widget }), ...(panel === undefined ? {} : { panel }) }), config.PORT);
  } else if (config.HEALTH_PORT !== undefined) {
    healthUrl = await listen(healthApp(assembly.runtime.storage), config.HEALTH_PORT);
  }
  if (config.DATABASE_URL === undefined && worker !== undefined && url !== undefined) demo = await seedDemo(assembly, worker, [url, ...origins], business);
  if (worker !== undefined) {
    assembly.instruments.observe(
      () => assembly.runtime.storage.operations(UNATTENDED_MS),
      (error) => logger.warn("The numbers of the work could not be read", { error: toAppError(error) }),
    );
  }
  worker?.start();
  documentWorker?.start();
  sender?.start();
  const cleaning = worker === undefined ? undefined : cleanRegularly(assembly.runtime.storage, logger, closing.signal);

  let stopped: Promise<void> | undefined;
  const stop = async (): Promise<void> => {
    logger.info("Stopping");
    closing.abort();
    // New requests are refused first, then the jobs end, and the database closes last.
    if (server !== undefined) await close(server);
    await phones?.idle();
    await Promise.all([worker?.stop(), documentWorker?.stop(), sender?.stop(), cleaning]);
    // Before the database: the last numbers are read from it.
    await exporting?.stop();
    await db.close();
  };
  return { ...(url === undefined ? {} : { url }), ...(healthUrl === undefined ? {} : { healthUrl }), ...(demo === undefined ? {} : { demo }), stop: () => (stopped ??= stop()) };
}
