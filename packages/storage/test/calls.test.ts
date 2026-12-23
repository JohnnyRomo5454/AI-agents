import { AgentEngine, defineTool, ToolRegistry } from "@ai-agents/agent-engine";
import { CONTRACT_NOW, contractRules } from "@ai-agents/connectors/testing";
import { MemoryCalendar } from "@ai-agents/connectors";
import type { AgentBlueprint, TenantId, TranscriptTurn } from "@ai-agents/contracts";
import { seededRandom } from "@ai-agents/core";
import { createGuards } from "@ai-agents/guards";
import { VoiceGateway } from "@ai-agents/voice";
import { callStoreContract } from "@ai-agents/voice/testing";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { blueprint, logger, useStorage } from "./helpers.ts";

const t = useStorage();
const receptionist = { ...blueprint, id: "receptionist" };

async function newBusiness(): Promise<TenantId> {
  const tenantId = await t.newTenant();
  await t.storage.forTenant(tenantId, (store) => store.agents.save(receptionist));
  return tenantId;
}

describe("the calls, in Postgres", () => {
  it.each(callStoreContract)("$name", ({ check }) => check(async () => ({ store: t.storage.calls, mine: await newBusiness(), theirs: await newBusiness() })));

  it("needs an agent that exists", async () => {
    const tenantId = await t.newTenant();
    await expect(t.storage.calls.open(tenantId, { callId: "c1", agentId: "nobody", from: "", to: "", language: "en", startedAt: CONTRACT_NOW })).rejects.toMatchObject({ code: "not_found" });
  });
});

/** The real engine, its real memory and the gateway: only the platform is missing. */
async function openLine() {
  const tenantId = await newBusiness();
  t.clock.advance(Date.parse(CONTRACT_NOW) - t.clock.now().getTime());
  const calendar = new MemoryCalendar({ rules: { [tenantId]: contractRules }, clock: t.clock, random: seededRandom(1) });
  const agent: AgentBlueprint = { ...receptionist, tenantId, version: 1, tools: ["book_visit"] };
  const book = defineTool({
    name: "book_visit",
    description: "Books",
    input: z.object({ startsAt: z.iso.datetime() }),
    effect: "external",
    approval: "customer",
    describe: () => "book a cleaning on Monday, March 9 at 09:00",
    run: async ({ startsAt }, context) => ({ code: (await calendar.book(context.tenantId, { service: "Cleaning", customerName: "Laura", customerPhone: "512-555-0142", startsAt, endsAt: startsAt }, context.idempotencyKey)).id }),
  });
  const { approvals, ledger, reserveBudget, trace, calls } = t.storage;
  const guards = createGuards();
  const engine = new AgentEngine({
    model: { name: "none", stream: () => { throw new Error("Not used"); } },
    tools: new ToolRegistry([book]),
    prices: { "mock-1": { input: 1, cachedInput: 1, output: 1 } },
    expectedModel: "mock-1",
    guards, clock: t.clock, logger, approvals, ledger, reserveBudget, trace,
  });
  const leads: string[] = [];
  const createGateway = () =>
    new VoiceGateway({
      tenantId, blueprint: agent, runner: engine, store: calls, guards, clock: t.clock, logger,
      crm: { name: "test", createLead: async (_, { message }) => ({ externalId: `lead_${leads.push(message)}` }), addNote: async () => undefined },
      tools: { book_visit: { say: () => "It is booked.", note: () => ({ result: "booked", done: "Booked." }) } },
      desk: { phone: "555-0100", isOpen: () => true },
      messageTools: [],
    });
  return { tenantId, calendar, createGateway, calls };
}

const at = (text: string, index: number): TranscriptTurn => ({ speaker: text.startsWith("caller") ? "caller" : "agent", text: text.slice(text.indexOf(" ") + 1), atSeconds: index });
const spoken = ["agent: Hi", "caller: A cleaning, Monday at nine", "agent: I will book a cleaning on Monday, March ninth at nine in the morning. Do you confirm?", "caller: Yes"].map(at);
const request = (toolCallId: string, tool: string, input: unknown, transcript: TranscriptTurn[]) => ({ type: "tool_requested" as const, callId: "c1", toolCallId, tool, input, transcript });

describe("a whole call, with everything in the database", () => {
  it("books once although each request arrives in two servers, and the last one after the end", async () => {
    const { tenantId, calendar, createGateway, calls } = await openLine();
    const [one, two] = [createGateway(), createGateway()];
    const ask = request("t1", "book_visit", { startsAt: "2026-03-09T14:00:00.000Z" }, spoken.slice(0, 2));
    const start = { type: "call_started" as const, callId: "c1", from: "+15125550142", to: "+15125550100", at: CONTRACT_NOW };
    await Promise.all([one.handle(start), two.handle(start), one.handle(ask), two.handle(ask)]);
    await one.handle({ type: "call_ended", callId: "c1", at: t.clock.now().toISOString(), endedBy: "caller", transcript: spoken, durationSeconds: 20 });
    const yes = request("t2", "confirm_action", {}, spoken);
    const replies = await Promise.all([one.handle(yes), two.handle(yes)]);
    await Promise.all([one.idle(), two.idle()]);
    expect(replies[0]?.data).toMatchObject({ status: "done" });
    expect(replies[1]).toEqual(replies[0]);
    expect(calendar.bookings(tenantId)).toHaveLength(1);

    const call = await calls.get(tenantId, "c1");
    expect(call).toMatchObject({ from: "+15125550142", report: { result: "booked" }, ended: { endedBy: "caller" } });
    const messages = await t.storage.forTenant(tenantId, (store) => store.messages.recent(call?.conversationId ?? "", 10));
    expect(messages.map(({ author, text }) => `${author}: ${text}`)).toEqual(spoken.map(({ speaker, text }) => `${speaker === "caller" ? "customer" : "agent"}: ${text}`));
    const conversation = await t.storage.forTenant(tenantId, (store) => store.conversations.get(call?.conversationId ?? ""));
    expect(conversation).toMatchObject({ channel: "voice", status: "closed", customer: { phone: "+15125550142" } });
  });

  it("forgets every call of a phone, and only them", async () => {
    const tenantId = await newBusiness();
    const open = (callId: string, from: string) => t.storage.calls.open(tenantId, { callId, agentId: "receptionist", from, to: "", language: "en", startedAt: CONTRACT_NOW });
    await open("a", "+15125550142");
    await open("b", "+15125550142");
    await open("c", "+15125550177");
    await t.storage.calls.begin(tenantId, "a", { toolCallId: "t", tool: "x", input: null, at: CONTRACT_NOW, turn: 0 });
    const erased = await t.storage.forTenant(tenantId, (store) => store.privacy.eraseCustomer("voice", "+15125550142"));
    expect(erased).toMatchObject({ conversations: 2, calls: 2, call_requests: 1 });
    expect(await t.storage.calls.get(tenantId, "a")).toBeNull();
    expect(await t.storage.calls.get(tenantId, "c")).not.toBeNull();
  });
});
