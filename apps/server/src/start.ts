/** Runs the server, the worker or both, and stops them without cutting anything in the middle. */
import { serve, type ServerType } from "@hono/node-server";
import type { PostgresJobWorker } from "@ai-agents/storage";
import { boot } from "./boot.ts";
import type { Config } from "./config.ts";
import { brightHome } from "./demo/bright-home.ts";
import { seedDemo, type Demo, type DemoBusiness } from "./demo/seed.ts";
import { createApp } from "./http/app.ts";

export interface Running {
  /** Where the server listens. Undefined when this process is only a worker. */
  url?: string;
  /** Only when there is no database: what was created to try it. */
  demo?: Demo;
  stop: () => Promise<void>;
}

/** Open requests have this long to end. */
const CLOSE_MS = 10_000;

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
  const { db, assembly, logger } = await boot(config, business);
  const closing = new AbortController();
  let worker: PostgresJobWorker | undefined;
  let documentWorker: PostgresJobWorker | undefined;
  let server: ServerType | undefined;
  let url: string | undefined;
  let demo: Demo | undefined;

  if (config.ROLE !== "server") {
    worker = assembly.createWorker();
    documentWorker = assembly.createDocumentWorker();
  }
  if (config.ROLE !== "worker") {
    const app = createApp(assembly.runtime, { closing: closing.signal, ...(widget === undefined ? {} : { widget }), ...(panel === undefined ? {} : { panel }) });
    const port = await new Promise<number>((resolve, reject) => {
      server = serve({ fetch: app.fetch, port: config.PORT }, (info) => resolve(info.port));
      server.once("error", reject);
    });
    url = `http://localhost:${port}`;
  }
  if (config.DATABASE_URL === undefined && worker !== undefined && url !== undefined) demo = await seedDemo(assembly, worker, [url, ...origins], business);
  worker?.start();
  documentWorker?.start();

  let stopped: Promise<void> | undefined;
  const stop = async (): Promise<void> => {
    logger.info("Stopping");
    closing.abort();
    // New requests are refused first, then the jobs end, and the database closes last.
    if (server !== undefined) await close(server);
    await Promise.all([worker?.stop(), documentWorker?.stop()]);
    await db.close();
  };
  return { ...(url === undefined ? {} : { url }), ...(demo === undefined ? {} : { demo }), stop: () => (stopped ??= stop()) };
}
