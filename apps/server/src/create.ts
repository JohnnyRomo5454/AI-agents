/** Puts the pieces together. The server, the demos and the tests all start from here. */
import type { Clock, DocumentSink, EmbeddingProvider, ModelProvider, TenantId, Tool } from "@ai-agents/contracts";
import { AgentEngine, ToolRegistry, type EngineOptions } from "@ai-agents/agent-engine";
import { createGuards } from "@ai-agents/guards";
import { DocumentProcess, DocumentReview, type DocumentPolicy, type DocumentType } from "@ai-agents/documents";
import { createSearchTool, Knowledge, type Tunings } from "@ai-agents/knowledge";
import type { Alerts, IdGenerator, Logger, ModelPrices } from "@ai-agents/core";
import { PostgresJobWorker, PostgresStorage, type Database } from "@ai-agents/storage";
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

/** To read documents: which types there are, what reads them and what each business decides. */
export interface DocumentParts {
  definitions: readonly DocumentType[];
  model: ModelProvider;
  /** By default, what passes every check is approved. */
  policy?: (tenantId: TenantId) => DocumentPolicy;
  /** Where the approved ones are sent. Without any, they stay approved and are downloaded. */
  sinks?: (tenantId: TenantId) => readonly DocumentSink[];
}

export interface RuntimeParts {
  documents?: DocumentParts;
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
  /** Reads documents, apart from the other worker: a pile of them never makes a person wait for an answer. */
  createDocumentWorker: (options?: Parameters<typeof createWorker>[1]) => PostgresJobWorker | undefined;
}

/** Documents read at once by each worker. */
const DOCUMENTS_AT_ONCE = 2;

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
  let documents: Runtime["documents"];
  if (parts.documents !== undefined) {
    const { definitions, model: reading, policy = () => ({ mode: "auto" }), sinks = () => [] } = parts.documents;
    const reader = new DocumentProcess({
      definitions,
      store: storage.documents,
      model: reading,
      prices,
      expectedModel,
      reserveBudget: storage.reserveBudgetUpTo(settings?.documentsBudgetShare ?? DEFAULT_SETTINGS.documentsBudgetShare),
      addCost: (tenantId, entry) => storage.forTenant(tenantId, (store) => store.costs.add(entry)),
      policy,
      sinks,
      signalsIn: (text) => guards.signalsIn(text),
      clock,
      logger,
    });
    documents = { reader, review: new DocumentReview(reader) };
  }
  const runtime: Runtime = {
    ...(documents === undefined ? {} : { documents }),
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
    createDocumentWorker: (options) => {
      if (documents === undefined) return undefined;
      const worker = new PostgresJobWorker({ storage, clock, logger, alerts: parts.alerts, pollMs: 200, concurrency: DOCUMENTS_AT_ONCE, ...options });
      documents.reader.handleJobs(worker);
      return worker;
    },
  };
}
