/* The whole process over a set of files, in memory: what the demo and the score use. */
import type { DocumentSink, ProcessedDocument, TenantId } from "@ai-agents/contracts";
import { createLogger, ManualClock, type ModelPrices } from "@ai-agents/core";
import { DocumentProcess, MemoryDocumentStore, type DocumentPolicy, type Extraction } from "@ai-agents/documents";
import { definitions } from "./definitions/index.ts";
import { mockReader } from "./mock/reader.ts";

export const PRICES: ModelPrices = { "mock-1": { input: 1, cachedInput: 0.1, output: 5 } };
export const POLICY: DocumentPolicy = { mode: "auto", defaultCurrency: "USD" };

export interface ReaderOptions {
  policy?: DocumentPolicy;
  sinks?: readonly DocumentSink[];
  change?: (reading: Extraction) => Extraction;
  /** The signs of somebody giving orders, as the guards of the agents find them. */
  signalsIn?: (text: string) => string[];
}

export function createReader({ policy = POLICY, sinks = [], change, signalsIn }: ReaderOptions = {}) {
  const clock = new ManualClock("2026-05-01T15:00:00.000Z");
  const store = new MemoryDocumentStore(clock);
  const costs: number[] = [];
  const process = new DocumentProcess({
    definitions,
    store,
    model: mockReader(definitions, change),
    prices: PRICES,
    expectedModel: "mock-1",
    reserveBudget: async () => ({ settle: async (usd) => void costs.push(usd) }),
    policy: () => policy,
    sinks: () => sinks,
    ...(signalsIn === undefined ? {} : { signalsIn }),
    clock,
    logger: createLogger({ level: "error", sink: () => undefined, secrets: [] }),
  });
  process.handleJobs(store);
  const documentsOf = async (tenantId: TenantId): Promise<ProcessedDocument[]> => (await store.list(tenantId, {}, { limit: 200 })).items;
  return { process, store, clock, documentsOf, cost: () => costs.reduce((total, usd) => total + usd, 0) };
}
