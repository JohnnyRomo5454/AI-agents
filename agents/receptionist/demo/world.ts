/** Bright Home with its phone on: its documents, calendar and CRM in memory, and a platform of voice that is not real. */
import { AgentEngine, buildSystemPrompt, MemoryApprovals, MemoryLedger, ToolRegistry } from "@ai-agents/agent-engine";
import { MemoryCalendar, type CalendarRules } from "@ai-agents/connectors";
import type { AgentBlueprint, Booking, CalendarPort, Clock, CrmPort, KnowledgeBase, ModelProvider, Tool } from "@ai-agents/contracts";
import { createLogger, ManualClock, toLocal, type Logger } from "@ai-agents/core";
import { createGuards } from "@ai-agents/guards";
import { createSearchTool } from "@ai-agents/knowledge";
import { brightHomePrices, memoryAttempts, MemoryCrm } from "@ai-agents/support/bright-home";
import { MemoryCallStore, VoiceGateway, type VoiceGatewayDeps } from "@ai-agents/voice";
import { FakeVoicePlatform, simulateCall, type CallMoment, type CallScript } from "@ai-agents/voice/testing";
import { BRIGHT_HOME, brightHomeCalendar, brightHomeDesk, brightHomeReceptionist, brightHomeServices, LATE_CHANGE, ON_DUTY, STARTS_BETWEEN, TIME_ZONE } from "../bright-home/index.ts";
import { createReceptionistTools } from "../tools.ts";
import { createReceptionistVoice } from "../voice.ts";
import { createPhoneModel } from "./model.ts";

/** Monday, July 20, at 10:00 in Riverton. */
export const NOW = "2026-07-20T15:00:00.000Z";
export const blueprint: AgentBlueprint = { ...brightHomeReceptionist, tenantId: BRIGHT_HOME, version: 1 };

/** The same codes every time. */
function repeatable(): () => number {
  let state = 20;
  return () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647;
}

/** The visits of three customers, already there before anybody calls. */
export const MARCUS = { customerName: "Marcus Reed", customerPhone: "512-555-0171", customerEmail: "marcus@example.test" };
export const RAMONA = { customerName: "Ramona Ortiz", customerPhone: "512-555-0177", customerEmail: "ramona@example.test" };
/** The one that nobody may reach. */
export const NORA = { customerName: "Nora Beck", customerPhone: "512-555-0188", customerEmail: "nora@example.test" };

export async function openCalendar(clock: Clock, rules: CalendarRules = brightHomeCalendar): Promise<{ calendar: MemoryCalendar; marcus: Booking; ramona: Booking; nora: Booking }> {
  // They called on that Monday, whatever the day of the call that comes now.
  let current: Clock = new ManualClock(NOW);
  const calendar = new MemoryCalendar({ rules: { [BRIGHT_HOME]: rules }, clock: { now: () => current.now() }, random: repeatable() });
  // Thursday, July 23, at 10:00, and today at 16:00: the second one is already late to cancel for free.
  const marcus = await calendar.book(BRIGHT_HOME, { ...MARCUS, service: "Standard cleaning", notes: "9 Cedar Lane", startsAt: "2026-07-23T15:00:00.000Z", endsAt: "2026-07-23T17:00:00.000Z" }, "seed-1");
  const ramona = await calendar.book(BRIGHT_HOME, { ...RAMONA, service: "Repair visit", notes: "31 Mill Road", startsAt: "2026-07-20T21:00:00.000Z", endsAt: "2026-07-20T22:00:00.000Z" }, "seed-2");
  const nora = await calendar.book(BRIGHT_HOME, { ...NORA, service: "Deep cleaning", notes: "4 Birch Court", startsAt: "2026-07-22T13:00:00.000Z", endsAt: "2026-07-22T17:00:00.000Z" }, "seed-3");
  current = clock;
  return { calendar, marcus, ramona, nora };
}

export const phoneVoice = (clock: Clock) => createReceptionistVoice({ services: brightHomeServices, today: () => toLocal(clock.now(), TIME_ZONE).date });
export const phoneModel = (clock: Clock): ModelProvider => createPhoneModel({ voice: phoneVoice(clock), today: () => toLocal(clock.now(), TIME_ZONE).date });

export function phoneTools({ knowledge, calendar, crm, clock }: { knowledge: Pick<KnowledgeBase, "search">; calendar: CalendarPort; crm: CrmPort; clock: Clock }): Tool[] {
  return [
    createSearchTool(knowledge),
    ...createReceptionistTools({ calendar, crm, clock, countAttempt: memoryAttempts(clock), timeZone: TIME_ZONE, services: brightHomeServices, startsBetween: STARTS_BETWEEN, lateChange: LATE_CHANGE }),
  ];
}

export interface PhoneOptions {
  knowledge: Pick<KnowledgeBase, "search">;
  now?: string;
  rules?: CalendarRules;
  /** Changes what happens inside: a calendar that is slow, or that somebody else uses. */
  aroundCalendar?: (calendar: MemoryCalendar) => CalendarPort;
  model?: ModelProvider;
  logger?: Logger;
  gateway?: Partial<VoiceGatewayDeps>;
}

export async function openPhone({ knowledge, now = NOW, rules, aroundCalendar, model, logger = createLogger({ level: "error", sink: () => undefined }), gateway: more = {} }: PhoneOptions) {
  const clock = new ManualClock(now);
  const { calendar, marcus, ramona, nora } = await openCalendar(clock, rules);
  const crm = new MemoryCrm();
  const store = new MemoryCallStore();
  const guards = createGuards();
  const engine = new AgentEngine({
    model: { name: "none", stream: () => { throw new Error("In a call, the model is the one of the platform"); } },
    guards,
    tools: new ToolRegistry(phoneTools({ knowledge, calendar: aroundCalendar?.(calendar) ?? calendar, crm, clock })),
    prices: brightHomePrices,
    expectedModel: "mock-1",
    clock,
    logger,
    approvals: new MemoryApprovals(),
    ledger: new MemoryLedger(),
    reserveBudget: async () => ({ settle: async () => undefined }),
  });
  const gateway = new VoiceGateway({
    tenantId: BRIGHT_HOME,
    blueprint,
    runner: engine,
    store,
    crm,
    guards,
    clock,
    logger,
    tools: phoneVoice(clock),
    desk: brightHomeDesk,
    onDuty: ON_DUTY,
    messageTools: ["take_message"],
    ...more,
  });
  const platform = new FakeVoicePlatform();
  const play = (script: Omit<CallScript, "to" | "greeting"> & { greeting?: string }): AsyncGenerator<CallMoment, void, undefined> =>
    simulateCall(
      { platform, receive: (request) => gateway.receive(platform, request), model: model ?? phoneModel(clock), systemPrompt: buildSystemPrompt(blueprint, clock.now()), tools: engine.actionsOf(blueprint), clock },
      { to: brightHomeDesk.phone, greeting: blueprint.greeting.en, ...script },
    );
  return { clock, calendar, crm, store, engine, gateway, platform, play, marcus, ramona, nora };
}
export type Phone = Awaited<ReturnType<typeof openPhone>>;
