import { AppError } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { ASKED, BOOK, bookings, createWorld, phone, QUESTION, tenantId, YES } from "./helpers.ts";

const agreed = [...ASKED, QUESTION, "caller: Yes, please"];

describe("after the call", () => {
  it("writes what was done, from the actions, and sends it to the CRM once", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.start();
    await call.ask(BOOK, ASKED);
    await call.ask(YES, agreed);
    const lines = [...agreed, "agent: It is booked at three in the afternoon.", "caller: Thanks, bye"];
    await call.end(lines);
    await call.end(lines);
    const { report, leadId } = await call.record();
    expect(report).toEqual({
      result: "booked",
      reason: "A cleaning tomorrow at three, please",
      summary: 'They said: "A cleaning tomorrow at three, please". Booked at 15:00 for Laura Gómez.',
      done: ["Booked at 15:00 for Laura Gómez."],
      nextSteps: [],
      warnings: [],
    });
    expect([...world.crm.leads.values()]).toEqual([{ firstName: "Laura", lastName: "Gómez", phone: "512-555-0142", message: "A cleaning tomorrow at three, please", source: "ai-agent:voice", conversationId: "call:c1" }]);
    expect([...world.crm.notes.values()]).toEqual([{ leadId, body: report?.summary }]);
  });

  it("does not believe a model that says that it booked", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.start();
    await call.end([...ASKED, "agent: Great, your visit is booked for tomorrow at three, and it costs $80.", "caller: Perfect, thank you"]);
    const { report } = await call.record();
    expect(report?.result).toBe("nothing");
    expect(report?.done).toEqual([]);
    expect(report?.warnings.join(" ")).toMatch(/there is none/);
    expect(report?.nextSteps.join(" ")).toContain("Read the warnings");
    expect([...world.crm.notes.values()][0]?.body).toContain("there is none");
  });

  it.each([
    ["before booking", 0, ASKED],
    ["after the question, without a yes", 1, [...ASKED, QUESTION]],
  ])("cut %s: nothing is booked and somebody knows it", async (_, requests, lines) => {
    const world = createWorld();
    const call = phone(world);
    await call.start();
    if (requests > 0) await call.ask(BOOK, ASKED);
    await call.end(lines);
    const { report } = await call.record();
    expect(report?.result).toBe("nothing");
    expect(report?.summary).toContain("Nothing was done.");
    if (requests > 0) expect(report?.nextSteps.join(" ")).toContain("They never said yes to this");
    expect(bookings(world)).toBe(0);
    expect(world.crm.leads.size).toBe(1);
  });

  it("cut while booking: it is booked once, and somebody has to tell them", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.start();
    await call.ask(BOOK, ASKED);
    await Promise.all([call.ask(YES, agreed), call.end(agreed)]);
    await world.gateway.idle();
    const { report } = await call.record();
    expect(report?.result).toBe("booked");
    expect(report?.nextSteps.join(" ")).toContain("Tell them: Booked at 15:00");
    expect(bookings(world)).toBe(1);
  });

  it("the end arrives before the last request: a yes that was said counts, and the record is written again", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.start();
    await call.ask(BOOK, ASKED);
    await call.end(agreed);
    expect((await call.record()).report?.result).toBe("nothing");
    world.clock.advance(3000);
    await call.ask(YES, agreed);
    expect((await call.record()).report?.result).toBe("booked");
    expect(bookings(world)).toBe(1);
    expect(world.crm.leads.size).toBe(1);
    expect(world.crm.notes.size).toBe(2);
  });

  it("a request that arrives long after the call does nothing", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.ask(BOOK, ASKED);
    await call.end(agreed);
    world.clock.advance(10 * 60_000);
    expect((await call.ask(YES, agreed)).data).toMatchObject({ status: "not_done" });
    expect(bookings(world)).toBe(0);
  });

  it("the start arrives last: the call is one, with its numbers", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.ask({ tool: "take_message", input: { text: "Call me" } }, ASKED);
    await call.end(ASKED);
    await call.start("+15125550177");
    expect(await call.record()).toMatchObject({ from: "+15125550177", report: { result: "message", nextSteps: ["Call them back."] } });
  });

  it("asks the platform to send the end again when the CRM is down, and then there is one lead", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.start();
    world.crm.isDown = true;
    await expect(call.end(ASKED)).rejects.toMatchObject({ code: "unavailable" });
    expect((await call.record()).report?.result).toBe("nothing");
    world.crm.isDown = false;
    await call.end(ASKED);
    expect([world.crm.leads.size, world.crm.notes.size]).toEqual([1, 1]);
  });

  it.each([
    ["nobody speaks", ["agent: Hi", "agent: Is anybody there?"], "no_answer", 0],
    ["only questions", ["agent: Hi", "caller: What time do you open tomorrow?"], "nothing", 1],
  ])("%s", async (_, lines, result, leads) => {
    const world = createWorld();
    const call = phone(world);
    await call.start();
    await call.end(lines);
    expect((await call.record()).report?.result).toBe(result);
    expect(world.crm.leads.size).toBe(leads);
  });

  it("a wrong number is not a customer", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.start();
    expect(await call.ask({ tool: "goodbye", input: {} }, ["agent: Hi", "caller: Sorry, wrong number"])).toMatchObject({ endCall: true, speech: "Goodbye." });
    await call.end(["agent: Hi", "caller: Sorry, wrong number", "agent: Goodbye."], "agent");
    expect((await call.record()).report?.result).toBe("wrong_number");
    expect(world.crm.leads.size).toBe(0);
  });

  it("a hidden number without a phone leaves a record, and no lead that nobody can call", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.start("");
    await call.end(["agent: Hi", "caller: I will call you later, thanks"]);
    expect((await call.record()).report?.summary).toContain("I will call you later");
    expect(world.crm.leads.size).toBe(0);
  });

  it("two calls at once do not mix", async () => {
    const world = createWorld();
    const [one, two] = [phone(world, "c1"), phone(world, "c2")];
    await Promise.all([one.ask(BOOK, ASKED), two.ask(BOOK, ASKED)]);
    await Promise.all([one.ask(YES, agreed), two.ask(YES, [...ASKED, QUESTION, "caller: No"])]);
    await Promise.all([one.end(agreed), two.end(ASKED)]);
    expect([(await one.record()).report?.result, (await two.record()).report?.result]).toEqual(["booked", "nothing"]);
    expect(bookings(world)).toBe(1);
    expect(await world.store.get(tenantId, "c3")).toBeNull();
  });

  it("is written in the language of the team, whatever the caller spoke", async () => {
    const world = createWorld({ deps: { teamLanguage: "es" } });
    const call = phone(world);
    await call.start();
    await call.ask(BOOK, ASKED);
    await call.end([...ASKED, QUESTION]);
    const { report } = await call.record();
    expect(report?.summary).toBe(
      'Dijo: "A cleaning tomorrow at three, please". No se hizo nada. Falta: No llegó a decir que sí, así que no se hizo: book Tuesday, July 21 at 15:00 for Laura Gómez.',
    );
    await phone(world, "c2").end(["agent: Hi", "agent: Is anybody there?"]);
    expect((await phone(world, "c2").record()).report?.summary).toBe("Nadie habló.");
  });

  it("tells the business of each call, also when the CRM is down, and again when the record changes", async () => {
    const told: string[] = [];
    const world = createWorld({ deps: { afterCall: async (call, { report, contact }) => void told.push(`${call.callId} ${call.from} ${report.result} ${contact.name ?? "-"} ${call.report?.result ?? "-"}`) } });
    const call = phone(world);
    await call.start();
    await call.ask(BOOK, ASKED);
    world.crm.isDown = true;
    await expect(call.end(agreed)).rejects.toMatchObject({ code: "unavailable" });
    world.crm.isDown = false;
    await call.ask(YES, agreed);
    expect(told).toEqual(["c1 +15125550177 nothing - nothing", "c1 +15125550177 booked Laura Gómez booked"]);
  });

  it("asks for the end again when the business could not be told", async () => {
    let isBroken = true;
    const world = createWorld({ deps: { afterCall: async () => (isBroken ? Promise.reject(new AppError("unavailable", "The database is down")) : undefined) } });
    const call = phone(world);
    await call.start();
    await expect(call.end(ASKED)).rejects.toMatchObject({ code: "unavailable" });
    expect(world.crm.leads.size).toBe(0);
    isBroken = false;
    await call.end(ASKED);
    expect(world.crm.leads.size).toBe(1);
  });
});
