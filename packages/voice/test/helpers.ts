import { AgentEngine, defineTool, MemoryApprovals, MemoryLedger, ToolRegistry } from "@ai-agents/agent-engine";
import { AppError, type AgentBlueprint, type CallStore, type CrmPort, type LeadInput, type TenantId, type Tool, type TranscriptTurn, type VoiceEvent, type VoiceToolReply } from "@ai-agents/contracts";
import { createLogger, ManualClock } from "@ai-agents/core";
import { createGuards } from "@ai-agents/guards";
import { z } from "zod";
import { MemoryCallStore, VoiceGateway, type VoiceGatewayDeps, type VoiceTool } from "../src/index.ts";

export const tenantId = "bright-home" as TenantId;
/** Monday, 10:00 in Chicago. */
export const NOW = "2026-07-20T15:00:00.000Z";

export const blueprint: AgentBlueprint = {
  id: "receptionist",
  version: 1,
  tenantId,
  name: "Bright Home receptionist",
  purpose: "Answers calls and books visits.",
  instructions: "Be short.",
  tone: "Warm.",
  languages: ["en", "es"],
  tools: ["find_times", "book", "take_message", "goodbye", "report_emergency"],
  collections: [],
  limits: { maxSteps: 6, maxToolCalls: 6, maxCostUsd: 1, timeoutMs: 10_000 },
  handoff: { maxUnanswered: 2, sensitiveTopics: ["lawyer"], message: { en: "A person will take your call.", es: "Te atenderá una persona." } },
  greeting: { en: "Hi, I am the AI assistant of Bright Home.", es: "Hola, soy el asistente de IA de Bright Home." },
};

/** A CRM that can be down. */
export class TestCrm implements CrmPort {
  readonly name = "test";
  readonly leads = new Map<string, LeadInput>();
  readonly notes = new Map<string, { leadId: string; body: string }>();
  isDown = false;

  async createLead(_: TenantId, lead: LeadInput, key: string): Promise<{ externalId: string }> {
    if (this.isDown) throw new AppError("unavailable", "The CRM is down", { retryable: false });
    if (!this.leads.has(key)) this.leads.set(key, lead);
    return { externalId: `lead:${key}` };
  }
  async addNote(_: TenantId, note: { leadId: string; body: string }, key: string): Promise<void> {
    if (this.isDown) throw new AppError("unavailable", "The CRM is down", { retryable: false });
    if (!this.notes.has(key)) this.notes.set(key, note);
  }
}

const voice: Record<string, VoiceTool> = {
  find_times: { say: () => "There is time at three." },
  book: {
    say: (data, language) => (language === "es" ? `Listo, reservado a las ${(data as { time: string }).time}.` : `It is booked at ${(data as { time: string }).time}.`),
    note: (input) => {
      const { time, name } = input as { time: string; name: string };
      return { result: "booked", done: `Booked at ${time} for ${name}.`, contact: { name, phone: "512-555-0142" } };
    },
  },
  take_message: { say: () => "The team has it.", note: (input) => ({ result: "message", done: `Message: ${(input as { text: string }).text}.`, nextStep: "Call them back.", contact: { name: "Laura" } }) },
  goodbye: { say: () => "Goodbye.", note: () => ({ result: "wrong_number" }), then: () => "hang_up" },
  report_emergency: { say: () => "", then: () => "emergency" },
};

export interface WorldOptions {
  /** Replaces what a tool does. */
  run?: Record<string, (input: never) => Promise<unknown>>;
  deps?: Partial<VoiceGatewayDeps>;
  isOpen?: boolean;
  store?: CallStore;
}

export function createWorld({ run = {}, deps = {}, isOpen = true, store = new MemoryCallStore() }: WorldOptions = {}) {
  const clock = new ManualClock(NOW);
  const ran: { tool: string; input: unknown; key: string }[] = [];
  const base: Tool[] = [
    defineTool({ name: "find_times", description: "Free times.", input: z.object({ when: z.string() }), effect: "read", approval: "none", run: async () => ({ options: ["15:00"] }) }),
    defineTool({
      name: "book",
      description: "Books.",
      input: z.object({ time: z.string(), name: z.string().default("Laura Gómez") }),
      effect: "external",
      approval: "customer",
      describe: ({ time, name }, language) => (language === "es" ? `reservar el martes 21 de julio a las ${time} para ${name}` : `book Tuesday, July 21 at ${time} for ${name}`),
      run: async ({ time }) => ({ booked: true, time }),
    }),
    defineTool({ name: "take_message", description: "Takes a message.", input: z.object({ text: z.string() }), effect: "external", approval: "none", run: async () => ({ taken: true }) }),
    defineTool({ name: "goodbye", description: "Hangs up.", input: z.object({}), effect: "read", approval: "none", run: async () => ({}) }),
    defineTool({ name: "report_emergency", description: "Danger.", input: z.object({}), effect: "read", approval: "none", run: async () => ({}) }),
  ];
  const tools = base.map((tool): Tool => ({
    ...tool,
    run: (input, context) => {
      ran.push({ tool: tool.name, input, key: context.idempotencyKey });
      const own = run[tool.name];
      return own === undefined ? tool.run(input, context) : own(input as never);
    },
  }));
  const logs: string[] = [];
  const logger = createLogger({ level: "debug", sink: (line) => logs.push(line), secrets: [] });
  const guards = createGuards();
  const engine = new AgentEngine({
    model: { name: "none", stream: () => { throw new Error("The model of the engine has nothing to do in a call"); } },
    guards,
    tools: new ToolRegistry(tools),
    prices: { "mock-1": { input: 1, cachedInput: 1, output: 1 } },
    expectedModel: "mock-1",
    clock,
    logger,
    approvals: new MemoryApprovals(),
    ledger: new MemoryLedger(),
    reserveBudget: async () => ({ settle: async () => undefined }),
    options: { retryDelayMs: 0 },
  });
  const crm = new TestCrm();
  const createGateway = (more: Partial<VoiceGatewayDeps> = {}): VoiceGateway =>
    new VoiceGateway({
      tenantId,
      blueprint,
      runner: engine,
      store,
      crm,
      guards,
      clock,
      logger,
      tools: voice,
      desk: { phone: "+15125550100", isOpen: () => isOpen },
      onDuty: { phone: "+15125550142" },
      messageTools: ["take_message"],
      ...deps,
      ...more,
    });
  const gateway = createGateway();
  return { gateway, createGateway, store, crm, clock, ran, logs, engine };
}
export type World = ReturnType<typeof createWorld>;

/** What was said until now, written "agent: Hi" and "caller: Hello". */
export const talk = (...lines: string[]): TranscriptTurn[] =>
  lines.map((line, index) => {
    const at = line.indexOf(": ");
    return { speaker: line.slice(0, at) as TranscriptTurn["speaker"], text: line.slice(at + 2), atSeconds: index * 3 };
  });

export const QUESTION = "agent: Here is what I will do: book Tuesday, July twenty-first at three in the afternoon for Laura Gómez. Do you confirm?";
export const BOOK = { tool: "book", input: { time: "15:00" } };
export const YES = { tool: "confirm_action", input: {} };
export const ASKED = ["agent: Hi", "caller: A cleaning tomorrow at three, please"];

/** One call, seen from the platform. */
export function phone({ gateway, clock, store }: World, callId = "c1") {
  let count = 0;
  return {
    start: (from = "+15125550177") => gateway.handle({ type: "call_started", callId, from, to: "+15125550100", at: clock.now().toISOString() }),
    ask: async ({ tool, input }: { tool: string; input: unknown }, lines: string[] | undefined, toolCallId = `t${++count}`, to = gateway): Promise<VoiceToolReply> => {
      const event: VoiceEvent = { type: "tool_requested", callId, toolCallId, tool, input, ...(lines === undefined ? {} : { transcript: talk(...lines) }) };
      const reply = await to.handle(event);
      if (reply === undefined) throw new Error("There is no answer");
      return reply;
    },
    end: (lines: string[], endedBy: "caller" | "agent" | "transfer" | "error" = "caller") =>
      gateway.handle({ type: "call_ended", callId, at: clock.now().toISOString(), endedBy, transcript: talk(...lines), durationSeconds: 60 }),
    record: async () => {
      const call = await store.get(tenantId, callId);
      if (call === null) throw new Error("There is no call");
      return call;
    },
  };
}
export const bookings = ({ ran }: World): number => ran.filter(({ tool }) => tool === "book").length;
