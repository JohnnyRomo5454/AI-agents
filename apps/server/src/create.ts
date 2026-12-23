/** Puts the pieces together. The server, the demos and the tests all start from here. */
import type { Clock, EmbeddingProvider, ModelProvider, TenantId, Tool } from "@ai-agents/contracts";
import { AgentEngine, ToolRegistry, type EngineOptions } from "@ai-agents/agent-engine";
import { createGuards } from "@ai-agents/guards";
import { createSearchTool, Knowledge, type Tunings } from "@ai-agents/knowledge";
import type { Alerts, IdGenerator, Logger, ModelPrices } from "@ai-agents/core";
import { PostgresStorage, type Database, type PostgresJobWorker } from "@ai-agents/storage";
import type { Runtime } from "./runtime.ts";
import { randomToken, sha256, type TokenSource } from "./secrets.ts";
import { DEFAULT_SETTINGS, type Settings } from "./settings.ts";
import { createWorker } from "./worker.ts";

/** What the server gives to the tools of an agent. */
export interface ToolHelp {
  clock: Clock;
  /** How many times `key` was counted in this window, this one included. In the database, so it holds with any number of servers. */
  countAttempt: (tenantId: TenantId, key: string, windowMs: number) => Promise<number>;
}

export interface RuntimeParts {
  db: Database;
  model: ModelProvider;
  /** Name, in `prices`, of the model that will probably answer. */
  expectedModel: string;
  prices: ModelPrices;
  embeddings: EmbeddingProvider;
  tunings: Tunings;
  /** What the business can do. Searching its documents is always added. */
  tools: readonly Tool[] | ((help: ToolHelp) => readonly Tool[]);
  clock: Clock;
  ids: IdGenerator;
  logger: Logger;
  alerts: Alerts;
  serverSecret: string;
  token?: TokenSource;
  settings?: Partial<Settings>;
  fetch?: Runtime["fetch"];
  wait?: Runtime["wait"];
  engineOptions?: EngineOptions;
}

export interface Assembly {
  runtime: Runtime;
  knowledge: Knowledge;
  /** A worker that answers messages, sends them and indexes documents. */
  createWorker: (options?: Parameters<typeof createWorker>[1]) => PostgresJobWorker;
}

export function assemble(parts: RuntimeParts): Assembly {
  const { db, clock, ids, logger, model, prices, expectedModel, embeddings, tunings, settings } = parts;
  const countAttempt: ToolHelp["countAttempt"] = (tenantId, key, windowMs) =>
    // Only a hash is stored: the key can have the phone of a customer.
    storage.forServer(tenantId, (_, server) => server.limits.hit(sha256(`${parts.serverSecret} ${key}`), windowMs));
  const own = typeof parts.tools === "function" ? parts.tools({ clock, countAttempt }) : parts.tools;
  const names = ["search_knowledge", ...own.map(({ name }) => name)];
  const storage = new PostgresStorage({ db, clock, ids, logger, catalog: { tools: names } });
  const knowledge = new Knowledge({ storage, embeddings: [embeddings], tunings, prices, reserveBudget: storage.reserveBudget, clock, logger });
  const tools = new ToolRegistry([createSearchTool(knowledge), ...own]);
  const guards = createGuards();
  const engine = new AgentEngine({
    model,
    tools,
    guards,
    prices,
    expectedModel,
    clock,
    logger,
    approvals: storage.approvals,
    ledger: storage.ledger,
    reserveBudget: storage.reserveBudget,
    trace: storage.trace,
    ...(parts.engineOptions === undefined ? {} : { options: parts.engineOptions }),
  });
  const runtime: Runtime = {
    storage,
    engine,
    tools,
    guards,
    clock,
    ids,
    token: parts.token ?? randomToken,
    logger,
    alerts: parts.alerts,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    serverSecret: parts.serverSecret,
    fetch: parts.fetch ?? {},
    ...(parts.wait === undefined ? {} : { wait: parts.wait }),
  };
  return {
    runtime,
    knowledge,
    createWorker: (options) => {
      const worker = createWorker(runtime, options);
      knowledge.handleJobs(worker);
      return worker;
    },
  };
}
