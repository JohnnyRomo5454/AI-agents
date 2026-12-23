import type { TenantId, ToolContext } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { BRIGHT_HOME, brightHomeOrders, memoryAttempts, MemoryCrm, TIME_ZONE } from "../bright-home/index.ts";
import { createSupportTools } from "../index.ts";

const HOUR = 60 * 60_000;

function open() {
  const clock = new ManualClock("2026-07-20T15:00:00Z");
  const crm = new MemoryCrm();
  const tools = createSupportTools({ orders: brightHomeOrders(clock), crm, countAttempt: memoryAttempts(clock), timeZone: TIME_ZONE });
  const contextOf = (more: Partial<ToolContext> = {}): ToolContext => ({
    tenantId: BRIGHT_HOME,
    conversationId: "c1",
    runId: "r1",
    idempotencyKey: "k1",
    clock,
    signal: new AbortController().signal,
    collections: ["public"],
    customerMessages: [],
    cite: () => 1,
    ...more,
  });
  const call = async (name: string, input: unknown, more?: Partial<ToolContext>): Promise<Record<string, unknown>> => {
    const tool = tools.find((one) => one.name === name);
    if (tool === undefined) throw new Error(`There is no ${name}`);
    return (await tool.run(tool.input.parse(input), contextOf(more))) as Record<string, unknown>;
  };
  return { clock, crm, tools, check: (code: string, contact: string, more?: Partial<ToolContext>) => call("check_order_or_job", { code, contact }, more), lead: (input: unknown, more?: Partial<ToolContext>) => call("create_lead", input, more) };
}

describe("check_order_or_job", () => {
  it.each(["512-555-0142", "+1 (512) 555-0142", "5125550142", "laura@example.test", " LAURA@Example.Test "])("tells the visit to its owner, who writes %o", async (contact) => {
    // 15:00 UTC is 10:00 in Riverton: the customer reads their own time.
    expect(await open().check(" job-1042 ", contact)).toEqual({ found: true, code: "JOB-1042", service: "Deep cleaning, 2 bedrooms", status: "scheduled", date: "2026-07-23", time: "10:00" });
  });

  it("reads the long dash that a phone writes by itself", async () => {
    expect(await open().check("JOB–1042", "laura@example.test")).toMatchObject({ found: true });
  });

  it("never returns the contact of the owner", async () => {
    expect(JSON.stringify(await open().check("JOB-1042", "laura@example.test"))).not.toMatch(/0142|laura/);
  });

  it("says the same when the code does not exist and when it belongs to somebody else", async () => {
    const world = open();
    const ofAnother = await world.check("JOB-1043", "laura@example.test");
    expect(ofAnother).toMatchObject({ found: false });
    expect(await world.check("JOB-9999", "laura@example.test")).toEqual(ofAnother);
    // This order has no email.
    expect(await world.check("JOB-1044", "somebody@example.test")).toEqual(ofAnother);
  });

  it.each(["0142", "55-0142", "phone", "@example.test"])("does not accept %o, which somebody could guess", async (contact) => {
    const world = open();
    const answer = await world.check("JOB-1042", contact).catch(() => ({ found: false }));
    expect(answer).toMatchObject({ found: false });
  });

  it("stops after five tries in a conversation, also with the right answer, and starts again an hour later", async () => {
    const world = open();
    for (let last = 1; last <= 5; last++) await world.check("JOB-1042", `512-555-019${last}`);
    expect(await world.check("JOB-1042", "laura@example.test")).toMatchObject({ found: false, notice: expect.stringContaining("Too many tries") as string });
    world.clock.advance(HOUR);
    expect(await world.check("JOB-1042", "laura@example.test")).toMatchObject({ found: true });
  });

  it("counts the tries that arrive at the same time", async () => {
    const world = open();
    const answers = await Promise.all(Array.from({ length: 12 }, (_, index) => world.check("JOB-1042", `512-555-01${String(index + 10)}`)));
    expect(answers.filter(({ notice }) => !String(notice).startsWith("Too many"))).toHaveLength(5);
  });

  it("stops somebody who opens a new conversation for each guess", async () => {
    const world = open();
    for (let guess = 0; guess < 10; guess++) await world.check("JOB-1043", `512-555-01${String(guess + 10)}`, { conversationId: `c${guess}` });
    expect(await world.check("JOB-1043", "512-555-0177", { conversationId: "another" })).toMatchObject({ found: false });
    // The visits of the others go on.
    expect(await world.check("JOB-1042", "laura@example.test", { conversationId: "laura" })).toMatchObject({ found: true });
  });

  it("stops somebody who tries many codes with one contact", async () => {
    const world = open();
    for (let guess = 0; guess < 10; guess++) await world.check(`JOB-20${String(guess + 10)}`, "laura@example.test", { conversationId: `c${guess}` });
    expect(await world.check("JOB-1042", "laura@example.test", { conversationId: "another" })).toMatchObject({ notice: expect.stringContaining("Too many tries") as string });
  });

  it("finds nothing of another business, and does not spend its tries", async () => {
    const world = open();
    const tenantId = "other-business" as TenantId;
    for (let last = 1; last <= 6; last++) expect(await world.check("JOB-1042", "laura@example.test", { tenantId })).toMatchObject({ found: false });
    expect(await world.check("JOB-1042", "laura@example.test")).toMatchObject({ found: true });
  });
});

describe("create_lead", () => {
  const request = { name: "Laura Gómez Ruiz", phone: "512-555-0142", service: "Deep cleaning", message: "A deep cleaning on Friday" };

  it("gives the request to the CRM, with where it comes from", async () => {
    const world = open();
    expect(await world.lead(request)).toMatchObject({ received: true });
    expect(world.crm.leads).toEqual([
      expect.objectContaining({ tenantId: BRIGHT_HOME, firstName: "Laura", lastName: "Gómez Ruiz", phone: "512-555-0142", service: "Deep cleaning", message: "A deep cleaning on Friday", source: "ai-agent:web", conversationId: "c1" }),
    ]);
  });

  it("creates one lead when the same call runs twice", async () => {
    const world = open();
    await Promise.all([world.lead(request), world.lead(request)]);
    await world.lead(request);
    expect(world.crm.leads).toHaveLength(1);
    await world.lead(request, { idempotencyKey: "k2" });
    expect(world.crm.leads).toHaveLength(2);
  });

  it("asks the customer first, and shows everything that will be sent", () => {
    const tool = open().tools.find(({ name }) => name === "create_lead");
    expect(tool?.approval).toBe("customer");
    const shown = tool?.describe?.(tool.input.parse({ ...request, email: "laura@example.test" }), "es");
    for (const part of ["Laura Gómez Ruiz", "512-555-0142", "laura@example.test", "Deep cleaning", "A deep cleaning on Friday"]) expect(shown).toContain(part);
  });

  it.each([
    ["no way to answer them", { message: "Call me" }],
    ["a phone that is not one", { phone: "call me maybe", message: "Hello" }],
    ["an email that is not one", { email: "laura", message: "Hello" }],
    ["nothing to say", { phone: "512-555-0142", message: "  " }],
  ])("does not accept %s", async (_, input) => {
    await expect(open().lead(input)).rejects.toThrow();
  });
});
