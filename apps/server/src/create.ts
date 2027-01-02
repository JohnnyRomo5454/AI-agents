/** Puts the pieces together. The server, the demos and the tests all start from here. */
import type { Clock, DocumentSink, EmbeddingProvider, ModelProvider, TenantId, Tool } from "@ai-agents/contracts";
import { AgentEngine, MemoryApprovals, MemoryLedger, ToolRegistry, type EngineOptions } from "@ai-agents/agent-engine";
import { createGuards } from "@ai-agents/guards";
import { Connections, type Fetch, type OAuthProvider } from "@ai-agents/connectors";
import { simulated } from "./http/agents.ts";
import { DocumentProcess, DocumentReview, type DocumentPolicy, type DocumentType } from "@ai-agents/documents";
import { createSearchTool, Knowledge, topicOf, type Tunings } from "@ai-agents/knowledge";
import { createSealer, sleep, type Alerts, type IdGenerator, type Logger, type ModelPrices } from "@ai-agents/core";
import { PostgresJobWorker, PostgresStorage, type Database } from "@ai-agents/storage";
import { evaluate, type Suite } from "./evaluations.ts";
import { noteSpending } from "./flow/budget.ts";
import type { BusinessFolder } from "./phone/folder.ts";
import { PHONE_TOOLS, type LineDeps } from "./phone/line.ts";
import { Phones } from "./phone/phones.ts";
import { modelViewer, type Listener } from "./readers.ts";
import type { Runtime } from "./runtime.ts";
import { randomToken, sha256, type TokenSource } from "./secrets.ts";
import { globalTelemetry, instruments, type Instruments, type Telemetry } from "./telemetry/instruments.ts";
import { DEFAULT_SETTINGS, type Settings } from "./settings.ts";
import { createSendWorker, createWorker, onLostJob } from "./worker.ts";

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

/** The accounts that a business can connect. */
export interface ConnectionParts {
  providers: readonly OAuthProvider[];
  /** Registered in the app of each provider: the page of the panel that takes the answer. */
  redirectUri: string;
  fetch?: Fetch;
}

/** The phones that this server answers. */
export interface PhoneParts extends Pick<LineDeps, "fetch" | "random" | "stage"> {
  businesses: readonly BusinessFolder[];
}

export interface RuntimeParts {
  documents?: DocumentParts;
  phones?: PhoneParts;
  connections?: ConnectionParts;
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
  /** Hears the voice messages of the customers. */
  listen?: Listener;
  /** Sees their pictures. Only a real model can. */
  sees?: ModelProvider;
  engineOptions?: EngineOptions;
  /** Where the numbers and traces go. By default, the global ones of OpenTelemetry, which do nothing until set up. */
  telemetry?: Telemetry;
  /** The test cases of an assistant, to check a draft before publishing it. */
  evaluations?: (tenantId: TenantId, agentId: string) => (() => Promise<Suite>) | undefined;
}

export interface Assembly {
  runtime: Runtime;
  instruments: Instruments;
  knowledge: Knowledge;
  /** A worker that answers messages, sends them and indexes documents. */
  createWorker: (options?: Parameters<typeof createWorker>[1]) => PostgresJobWorker;
  /** Only sends what is written, so that nothing that answers or reads makes it wait. */
  createSendWorker: (options?: Parameters<typeof createSendWorker>[1]) => PostgresJobWorker;
  /** Reads documents, apart from the other worker: a pile of them never makes a person wait for an answer. */
  createDocumentWorker: (options?: Parameters<typeof createWorker>[1]) => PostgresJobWorker | undefined;
}

/** Documents read at once by each worker. */
const DOCUMENTS_AT_ONCE = 2;

export function assemble(parts: RuntimeParts): Assembly {
  const { db, clock, ids, logger, prices, expectedModel, embeddings, tunings, settings } = parts;
  const measure = instruments(parts.telemetry ?? globalTelemetry(), clock);
  const model = measure.model(parts.model);
  const countAttempt: ToolHelp["countAttempt"] = (tenantId, key, windowMs) =>
    // Only a hash is stored: the key can have the phone of a customer.
    storage.forServer(tenantId, (_, server) => server.limits.hit(sha256(`${parts.serverSecret} ${key}`), windowMs));
  const own = typeof parts.tools === "function" ? parts.tools({ clock, countAttempt }) : parts.tools;
  const names = ["search_knowledge", ...own.map(({ name }) => name), ...(parts.phones === undefined ? [] : PHONE_TOOLS)];
  const storage = new PostgresStorage({ db, clock, ids, logger, catalog: { tools: names } });
  const knowledge = new Knowledge({ storage, embeddings: [embeddings], tunings, prices, reserveBudget: storage.reserveBudget, clock, logger });
  const search = createSearchTool(knowledge);
  /** What nobody could answer is written down, for the team to add the answer. */
  const noting: typeof search = {
    ...search,
    run: async (input, context) => {
      const output = await search.run(input, context);
      if (!output.answerable) {
        const { tenantId, conversationId, runId } = context;
        await storage
          .forServer(tenantId, (_, server) => server.panel.noteUnanswered({ conversationId, question: input.question, topic: topicOf(input.question) }))
          // It is a note for later: the customer gets their answer without it.
          .catch((error: unknown) => logger.warn("A question without an answer was not written down", { tenantId, conversationId, runId, error }));
      }
      return output;
    },
  };
  const toolList: readonly Tool[] = [noting, ...own];
  const tools = new ToolRegistry(toolList);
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
      model: measure.model(reading),
      prices,
      expectedModel,
      reserveBudget: storage.reserveBudgetUpTo(settings?.documentsBudgetShare ?? DEFAULT_SETTINGS.documentsBudgetShare),
      addCost: async (tenantId, entry) => {
        await storage.forTenant(tenantId, (store) => store.costs.add(entry));
        await noteSpending(runtime, tenantId);
      },
      policy,
      sinks,
      signalsIn: (text) => guards.signalsIn(text),
      clock,
      logger,
    });
    documents = { reader, review: new DocumentReview(reader) };
  }
  /** An assistant that is being tried: its documents, and nothing that is kept or done. */
  const draftEngine = (draftTools: readonly Tool[]): AgentEngine =>
    new AgentEngine({
      model,
      // Without writing down what it could not answer: nobody asked it.
      tools: new ToolRegistry(draftTools.map((tool) => (tool.name === search.name ? search : tool))),
      guards,
      prices,
      expectedModel,
      clock,
      logger,
      approvals: new MemoryApprovals(),
      ledger: new MemoryLedger(),
      reserveBudget: storage.reserveBudget,
      trace: { record: async () => undefined },
      ...(parts.engineOptions === undefined ? {} : { options: parts.engineOptions }),
    });
  const token = parts.token ?? randomToken;
  let phones: Phones | undefined;
  if (parts.phones !== undefined) {
    const { businesses, ...more } = parts.phones;
    phones = new Phones(businesses, {
      storage,
      guards,
      clock,
      logger,
      prices,
      expectedModel,
      chatModel: model,
      countAttempt,
      token,
      alerts: parts.alerts,
      serverSecret: parts.serverSecret,
      ...more,
      ...(parts.wait === undefined ? {} : { wait: parts.wait }),
    });
  }
  const connections =
    parts.connections === undefined || parts.connections.providers.length === 0
      ? undefined
      : new Connections({
          ...parts.connections,
          store: storage.connections,
          coordinator: storage.coordinator,
          sealer: createSealer(parts.serverSecret, "connection-tokens"),
          clock,
          token,
          sleep: (ms) => sleep(ms),
        });
  const runtime: Runtime = {
    ...(documents === undefined ? {} : { documents }),
    ...(connections === undefined ? {} : { connections }),
    ...(phones === undefined ? {} : { phones }),
    knowledge,
    toolList,
    draftEngine,
    demoAccounts: [],
    evaluations: (tenantId, agentId) => {
      const suite = parts.evaluations?.(tenantId, agentId);
      if (suite === undefined) return undefined;
      return async (blueprint) => evaluate(await suite(), blueprint, toolList.filter(({ name }) => name !== search.name).map(simulated), clock);
    },
    storage,
    engine,
    tools,
    guards,
    clock,
    ids,
    token,
    logger,
    alerts: parts.alerts,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    serverSecret: parts.serverSecret,
    fetch: parts.fetch ?? {},
    readers: {
      ...(parts.listen === undefined ? {} : { listen: parts.listen }),
      ...(parts.sees === undefined ? {} : { look: modelViewer({ model: measure.model(parts.sees), prices, expectedModel, reserveBudget: storage.reserveBudget }) }),
    },
    ...(parts.wait === undefined ? {} : { wait: parts.wait }),
    measure,
  };
  return {
    runtime,
    knowledge,
    instruments: measure,
    createWorker: (options) => {
      const worker = createWorker(runtime, options);
      knowledge.handleJobs(worker);
      phones?.handleJobs(worker);
      return worker;
    },
    createSendWorker: (options) => createSendWorker(runtime, options),
    createDocumentWorker: (options) => {
      if (documents === undefined) return undefined;
      const worker = new PostgresJobWorker({ storage, clock, logger, alerts: parts.alerts, pollMs: 200, concurrency: DOCUMENTS_AT_ONCE, around: measure.job, onLost: onLostJob(runtime), ...options });
      documents.reader.handleJobs(worker);
      return worker;
    },
  };
}
