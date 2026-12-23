import type { AgentBlueprint, AgentEvent, Guards, ModelProvider, RunResult, TenantId, Tool, TraceStep } from "@ai-agents/contracts";
import { ManualClock, createLogger, detectLanguage } from "@ai-agents/core";
import { MockModel, type ScriptedStep } from "@ai-agents/models";
import { z } from "zod";
import {
  AgentEngine,
  MemoryApprovals,
  MemoryLedger,
  ToolRegistry,
  defineTool,
  type AgentRun,
  type EngineDeps,
  type MessageInput,
} from "../src/index.ts";

export const tenantId = "bright-home" as TenantId;

export const blueprint: AgentBlueprint = {
  id: "support",
  version: 1,
  tenantId,
  name: "Bright Home assistant",
  purpose: "Answers questions and books visits.",
  instructions: "Visits last two hours.",
  tone: "Friendly and short.",
  languages: ["en", "es"],
  tools: ["find_slots", "search_docs", "book_visit", "refund", "send_message", "save_note"],
  collections: [],
  limits: { maxSteps: 6, maxToolCalls: 10, maxCostUsd: 1, timeoutMs: 5000 },
  handoff: {
    maxUnanswered: 2,
    sensitiveTopics: ["legal", "refund over $500"],
    message: { en: "A person will write to you here.", es: "Una persona te escribirá por aquí." },
  },
  greeting: { en: "Hi, I am an AI assistant.", es: "Hola, soy un asistente de IA." },
};

export interface ToolCallSeen {
  tool: string;
  input: unknown;
  key: string;
  tenantId: string;
}

/** Tools that write down each time they really run. `replace` changes what one of them does. */
export function createTools(replace: Partial<Record<string, Partial<Tool>>> = {}) {
  const ran: ToolCallSeen[] = [];
  const base: Tool[] = [
    defineTool({
      name: "find_slots",
      description: "Free times on a day.",
      input: z.object({ day: z.string() }),
      effect: "read",
      approval: "none",
      run: async () => ["15:00"],
    }),
    defineTool({
      name: "search_docs",
      description: "Searches the documents.",
      input: z.object({ query: z.string() }),
      effect: "read",
      approval: "none",
      run: async () => ({ answerable: false, hits: [] }),
    }),
    defineTool({
      name: "book_visit",
      description: "Books a visit.",
      input: z.object({ time: z.string(), name: z.string().default("Laura") }),
      effect: "external",
      approval: "customer",
      describe: ({ time, name }, language) => (language === "es" ? `Reservar a las ${time} para ${name}` : `Book ${time} for ${name}`),
      run: async ({ time }) => ({ code: "B-1", time }),
    }),
    defineTool({
      name: "refund",
      description: "Refunds a payment.",
      input: z.object({ usd: z.number() }),
      effect: "external",
      approval: "staff",
      describe: ({ usd }) => `Refund $${usd}`,
      run: async () => "refunded",
    }),
    defineTool({
      name: "send_message",
      description: "Sends a message to the office.",
      input: z.object({ text: z.string() }),
      effect: "external",
      approval: "none",
      run: async () => "sent",
    }),
    defineTool({
      name: "save_note",
      description: "Saves a note.",
      input: z.object({ text: z.string() }),
      effect: "write",
      approval: "none",
      run: async () => undefined,
    }),
  ];
  const tools = base.map((tool): Tool => {
    const merged = { ...tool, ...replace[tool.name] };
    return {
      ...merged,
      run: (input, context) => {
        ran.push({ tool: merged.name, input, key: context.idempotencyKey, tenantId: context.tenantId });
        return merged.run(input, context);
      },
    };
  });
  return { tools, ran };
}

export const call = (name: string, input: unknown, id?: string) => ({ name, input, ...(id === undefined ? {} : { id }) });

/** They let everything pass: these tests are about the engine, and the real ones have theirs in `packages/guards`. */
export const openGuards: Guards = {
  checkMessage: (text) => (detectLanguage(text, "en") === detectLanguage(text, "es") ? { text, language: detectLanguage(text), notes: [] } : { text, notes: [] }),
  signalsIn: () => [],
  openAnswer: () => ({ check: () => undefined }),
};

export interface SetupOptions {
  tools?: Partial<Record<string, Partial<Tool>>>;
  model?: ModelProvider;
  deps?: Partial<EngineDeps>;
  blueprint?: Partial<AgentBlueprint>;
}

export function setup(steps: readonly ScriptedStep[], options: SetupOptions = {}) {
  const { tools, ran } = createTools(options.tools);
  const model = MockModel.script(steps);
  const clock = new ManualClock("2026-01-05T10:00:00Z");
  const approvals = new MemoryApprovals();
  const ledger = new MemoryLedger();
  const trace: TraceStep[] = [];
  const logs: string[] = [];
  const engine = new AgentEngine({
    guards: openGuards,
    model: options.model ?? model,
    tools: new ToolRegistry(tools),
    prices: { "mock-1": { input: 1, cachedInput: 0.1, output: 10 } },
    expectedModel: "mock-1",
    clock,
    logger: createLogger({ level: "debug", sink: (line) => logs.push(line), secrets: [] }),
    approvals,
    ledger,
    reserveBudget: async () => ({ settle: async () => undefined }),
    trace: { record: async (step) => void trace.push(step) },
    ...options.deps,
    options: { retryDelayMs: 0, ...options.deps?.options },
  });
  const agent = { ...blueprint, ...options.blueprint };
  const input = (message: string, extra: Partial<MessageInput> = {}): MessageInput => ({
    runId: "run_1",
    conversationId: "conv_1",
    blueprint: agent,
    language: "en",
    history: [],
    message,
    ...extra,
  });
  const ref = { tenantId, conversationId: "conv_1" };
  return { engine, model, clock, approvals, ledger, trace, logs, ran, input, ref, agent };
}

export interface Played {
  events: AgentEvent[];
  result: RunResult;
  messages: AgentRun["messages"];
}

export async function play(run: AgentRun, onEvent?: (event: AgentEvent) => void): Promise<Played> {
  const events: AgentEvent[] = [];
  for await (const event of run) {
    events.push(event);
    onEvent?.(event);
  }
  const last = events.at(-1);
  if (last?.type !== "finished") throw new Error("The run did not end with `finished`");
  if (events.filter(({ type }) => type === "finished").length !== 1) throw new Error("More than one `finished`");
  // True for every run of every test: what was streamed is exactly the final text.
  const streamed = events.map((event) => (event.type === "text" ? event.delta : "")).join("");
  if (streamed !== last.result.text) throw new Error(`Streamed "${streamed}" and finished with "${last.result.text}"`);
  return { events, result: last.result, messages: run.messages };
}

export const kinds = (events: readonly AgentEvent[]): string[] =>
  events.filter(({ type }) => type !== "text").map((event) => ("tool" in event ? `${event.type}:${event.tool}` : event.type));

export const handoffOf = (events: readonly AgentEvent[]) => events.find((event) => event.type === "handoff");
