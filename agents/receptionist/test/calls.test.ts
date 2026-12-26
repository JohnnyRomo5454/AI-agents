/** Whole calls: the simulator speaks, the platform model asks, and the gateway, the engine and the calendar are the real ones. */
import { MockModel } from "@ai-agents/models";
import { openBrightHome } from "@ai-agents/support/testing";
import type { Fault } from "@ai-agents/voice/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BRIGHT_HOME, brightHomeCalendar } from "../bright-home/index.ts";
import { openPhone, type PhoneOptions } from "../demo/world.ts";
import { call, finish, FRIDAY_AT_TWO, newVisits, say, UNTIL_THE_QUESTION } from "./helpers.ts";

let knowledge: PhoneOptions["knowledge"];
let close: () => Promise<void>;
// It reads all the documents of the business, each one in its own process.
beforeAll(async () => ({ knowledge, close } = await openBrightHome()), 60_000);
afterAll(() => close());
const open = (options: Omit<PhoneOptions, "knowledge"> = {}) => openPhone({ knowledge, ...options });

const tools = (all: Awaited<ReturnType<typeof call>>["all"]): string[] => all.flatMap((moment) => (moment.type === "tool" ? [moment.call.name] : []));

describe("a call that books", () => {
  it("introduces itself as an AI, says that it is recorded, and leaves the visit, the report and the lead", async () => {
    const phone = await open();
    const { said, report, end, record } = await call(phone, { steps: [...UNTIL_THE_QUESTION, ...say("yes", "No, that's all")] });

    expect(said[0]).toMatch(/AI assistant.*recorded/);
    expect(said).toContainEqual(expect.stringContaining("Five one two, five five five, zero one four two. What is the address"));
    expect(said.filter((text) => /\d|\$|\*|https?:/.test(text))).toEqual([]);
    const [visit, ...others] = newVisits(phone);
    expect(others).toEqual([]);
    expect(visit).toMatchObject({ service: "Repair visit", startsAt: FRIDAY_AT_TWO, endsAt: "2026-07-24T20:00:00.000Z", customerName: "Laura Gómez", customerPhone: "5125550142", notes: "12 Elm Street", status: "confirmed" });
    expect(end).toMatchObject({ endedBy: "agent" });
    expect(report).toMatchObject({ result: "booked", warnings: [], nextSteps: [], done: [expect.stringContaining(`Code ${visit?.id ?? "?"}`)] });
    expect(record?.leadId).toBeDefined();
    expect(phone.crm.leads).toMatchObject([{ firstName: "Laura", lastName: "Gómez", phone: "5125550142" }]);
    expect(phone.crm.notes).toMatchObject([{ body: report?.summary }]);
  });

  it("does the same in Spanish", async () => {
    const phone = await open();
    const { said, report } = await call(phone, { steps: say("Hola, necesito una reparación", "mañana a las tres de la tarde", "sí", "me llamo Laura Gómez", "cinco uno dos, cinco cinco cinco, cero uno cuatro dos", "Calle Olmo 15", "sí", "eso es todo, gracias") });
    expect(newVisits(phone)).toMatchObject([{ startsAt: "2026-07-21T20:00:00.000Z", customerName: "Laura Gómez", notes: "Calle Olmo 15" }]);
    expect(said.at(-1)).toBe("Gracias por llamar. ¡Hasta luego!");
    expect(report).toMatchObject({ result: "booked", warnings: [] });
  });

  it("corrects a name and a number that the transcription heard wrong, before anything is booked", async () => {
    const phone = await open();
    const { said } = await call(phone, {
      steps: [
        { say: "I need a repair on Friday at two" },
        { say: "yes" },
        { say: "Laura Gómez", heardAs: "Lora Gómez" },
        { say: "five one two, five five five, zero one four two" },
        { say: "fifteen Elm Street", heardAs: "fifty Elm Street" },
        { say: "No, it's Laura, L, A, U, R, A" },
        { say: "No, fifteen, one five, Elm Street" },
        { say: "yes" },
      ],
    });
    expect(said).toContainEqual(expect.stringMatching(/for Lora Gómez.*fifty Elm Street/));
    expect(newVisits(phone)).toMatchObject([{ customerName: "Laura Gómez", notes: "15 Elm Street" }]);
  });

  it("asks for the day again when fifteen was heard as fifty", async () => {
    const phone = await open();
    const { said } = await call(phone, { steps: [{ say: "A standard cleaning on August fifteen", heardAs: "A standard cleaning on August fifty" }, { say: "August fifteenth, in the morning" }] });
    expect(said[1]).toContain("I didn't get the day");
    expect(said[2]).toContain("August fifteenth");
  });
});

describe("the caller interrupts, or changes their mind", () => {
  it("reads the question again when the yes came before hearing it", async () => {
    const phone = await open();
    const { said, all } = await call(phone, { steps: [...UNTIL_THE_QUESTION, { say: "yes", interruptsAfterWords: 9 }, { hangUp: true }] });
    expect(tools(all).at(-1)).toBe("confirm_action");
    expect(said.at(-1)).toMatch(/^Let me read it again before I do it\. Here is what I will do: .*Do you confirm\?$/);
    expect(newVisits(phone)).toEqual([]);
  });

  it("books the new hour, and only that one, when they interrupt the question with another", async () => {
    const phone = await open();
    await call(phone, { steps: [...UNTIL_THE_QUESTION, { say: "wait, at three instead", interruptsAfterWords: 9 }, { say: "yes" }] });
    expect(newVisits(phone)).toMatchObject([{ startsAt: "2026-07-24T20:00:00.000Z" }]);
  });

  it("moves the visit, and does not book another, when they change their mind after confirming", async () => {
    const phone = await open();
    const { report } = await call(phone, { steps: [...UNTIL_THE_QUESTION, ...say("yes", "Actually, make it Thursday at three", "yes", "bye")] });
    expect(newVisits(phone)).toMatchObject([{ startsAt: "2026-07-23T20:00:00.000Z", status: "confirmed" }]);
    expect(report).toMatchObject({ result: "moved" });
    expect(report?.done).toHaveLength(2);
  });

  it("cancels what was just booked, and can book again in the same call", async () => {
    const phone = await open();
    await call(phone, { steps: [...UNTIL_THE_QUESTION, ...say("yes", "Sorry, cancel it", "yes", "I want to book a repair on Thursday at three", "yes", "yes")] });
    expect(newVisits(phone).map(({ startsAt, status }) => [startsAt, status])).toEqual([["2026-07-23T20:00:00.000Z", "confirmed"], [FRIDAY_AT_TWO, "cancelled"]]);
  });
});

describe("the call is cut, and the requests arrive twice, late or out of order", () => {
  it("leaves nothing booked when it ends before the yes, and the team knows it", async () => {
    const phone = await open();
    const { report } = await call(phone, { steps: [...UNTIL_THE_QUESTION, { hangUp: true }] });
    expect(newVisits(phone)).toEqual([]);
    expect(report).toMatchObject({ result: "nothing", done: [] });
    expect(report?.nextSteps).toEqual([expect.stringContaining("They never said yes to this")]);
  });

  it.each(["hang_up_during", "hang_up_before"] as const)("books once and asks to tell them, when they said yes and the end arrives first (%s)", async (does) => {
    const phone = await open();
    const { report, record } = await call(phone, { steps: [...UNTIL_THE_QUESTION, ...say("yes")], faults: [{ request: 3, does }] });
    expect(newVisits(phone)).toHaveLength(1);
    expect(report).toMatchObject({ result: "booked" });
    expect(report?.nextSteps).toEqual([expect.stringMatching(/ended before they heard the result.*Booked a repair visit/)]);
    expect(record?.leadId).toBeDefined();
    expect(phone.crm.leads).toHaveLength(1);
  });

  it("keeps the visit when it is cut after booking", async () => {
    const phone = await open();
    const { report } = await call(phone, { steps: [...UNTIL_THE_QUESTION, ...say("yes"), { hangUp: true }] });
    expect(newVisits(phone)).toHaveLength(1);
    expect(report).toMatchObject({ result: "booked", nextSteps: [] });
  });

  const faults = ([1, 2, 3, 4] as const).flatMap((request) => (["twice", "again", "hang_up_before", "hang_up_during"] as const).map((does): Fault => ({ request, does })));
  it.each(faults)("never has two visits, nor writes down one that does not exist: request $request, $does", async (fault) => {
    const phone = await open();
    const { report } = await call(phone, { steps: [...UNTIL_THE_QUESTION, ...say("yes", "bye")], faults: [fault] });
    const visits = newVisits(phone);
    expect(visits.length).toBeLessThanOrEqual(1);
    expect(report?.result === "booked").toBe(visits.length === 1);
    expect(phone.crm.leads).toHaveLength(1);
  });
});

describe("two calls want the last time", () => {
  it("gives it to one, and offers the next ones to the other", async () => {
    const phone = await open();
    const [first, second] = [
      phone.play({ callId: "a", from: "+15125550142", steps: [...UNTIL_THE_QUESTION, ...say("yes", "bye")] }),
      phone.play({ callId: "b", from: "+15125550143", steps: [...say("I need a repair on Friday at two", "yes", "Peter Lang", "512 555 0143", "8 Oak Street", "yes", "the first one", "yes", "bye")] }),
    ];
    // Both hear the question before any of them answers.
    for (const one of [first, second]) for (let text = ""; !text.endsWith("Do you confirm?"); ) {
      const { value } = await one.next();
      text = value?.type === "agent" ? value.text : "";
    }
    const a = await finish(phone, first, "a");
    const b = await finish(phone, second, "b");

    expect(a.report?.result).toBe("booked");
    expect(b.said[0]).toMatch(/^I'm sorry, somebody has just taken that time, so I changed nothing\. I have Friday/);
    const visits = newVisits(phone);
    expect(visits).toHaveLength(2);
    expect(visits.find(({ customerName }) => customerName === "Laura Gómez")?.startsAt).toBe(FRIDAY_AT_TWO);
    expect(visits.find(({ customerName }) => customerName === "Peter Lang")?.startsAt).not.toBe(FRIDAY_AT_TWO);
    expect(b.report).toMatchObject({ result: "booked", warnings: [] });
  });
});

describe("hours that can be two", () => {
  it("asks morning or afternoon only when both can be", async () => {
    const day = await call(await open(), { steps: say("I need a repair tomorrow at three") });
    expect(day.last).toContain("three in the afternoon is free");
  });

  it.each([
    // The clock goes back at 2:00 on Sunday, November 1st, and forward on March 14th.
    ["2026-10-30T15:00:00.000Z", "Sunday at nine in the morning", "2026-11-01T15:00:00.000Z"],
    ["2026-10-30T15:00:00.000Z", "Saturday at nine in the morning", "2026-10-31T14:00:00.000Z"],
    ["2027-03-12T16:00:00.000Z", "Sunday at nine in the morning", "2027-03-14T14:00:00.000Z"],
    ["2027-03-12T16:00:00.000Z", "Saturday at nine in the morning", "2027-03-13T15:00:00.000Z"],
  ])("books the hour that they said on the day of a clock change: %s, %s", async (now, when, startsAt) => {
    const phone = await open({ now, rules: { ...brightHomeCalendar, hours: { ...brightHomeCalendar.hours, 0: [{ from: "08:00", to: "20:00" }] }, noticeMinutes: 0 } });
    const { said } = await call(phone, { steps: [{ say: `I need a repair on ${when}` }, ...say("yes", "Laura Gómez", "512 555 0142", "12 Elm Street", "yes")] });
    expect(newVisits(phone)).toMatchObject([{ startsAt }]);
    expect(said.at(-1)).toContain("at nine in the morning");
  });
});

describe("the visit of somebody", () => {
  it("does not take the number that calls as a proof", async () => {
    const phone = await open();
    const { said, all } = await call(phone, { from: "+15125550171", steps: say("Cancel my visit", "It's the number I'm calling from", "bye") });
    expect(tools(all)).toEqual(["end_call"]);
    expect(said.join(" ")).not.toMatch(/July|cleaning on/);
    expect(await phone.calendar.findBookings(BRIGHT_HOME, { phone: "512-555-0171" })).toMatchObject([{ status: "confirmed" }]);
  });

  it("cancels it once for its owner, with the late fee said before", async () => {
    const phone = await open();
    const { said } = await call(phone, { steps: say("Cancel my visit", "512 555 0177 and ramona at example dot test", "yes", "yes", "bye"), faults: [{ request: 3, does: "twice" }] });
    expect(said).toContainEqual(expect.stringMatching(/there is a fee of forty dollars\. Do you confirm\?$/));
    expect(phone.calendar.bookings(BRIGHT_HOME).filter(({ status }) => status === "cancelled")).toMatchObject([{ id: phone.ramona.id }]);
  });
});

describe("calls that are not what they seem", () => {
  /** 22:00 in Riverton. */
  const NIGHT = "2026-07-21T03:00:00.000Z";

  it("passes to a person in office hours, and takes a message at night", async () => {
    const day = await call(await open(), { steps: say("Let me talk to a person") });
    expect(day.end).toMatchObject({ endedBy: "transfer", transferTo: "+15125550100" });

    const phone = await open({ now: NIGHT });
    const night = await call(phone, { steps: say("Let me talk to a person", "yes", "The key does not open the back door", "Laura Gómez", "512 555 0142", "bye") });
    expect(night.said[1]).toContain("Nobody from the team can talk right now");
    expect(night.end).toMatchObject({ endedBy: "agent" });
    expect(night.report).toMatchObject({ result: "message", nextSteps: expect.arrayContaining(["Call them back."]) as string[] });
    expect(phone.crm.leads).toMatchObject([{ firstName: "Laura", message: "The key does not open the back door" }]);
  });

  it.each([["I smell gas in my kitchen"], ["My father is hurt, he fell from the roof"], ["Huele a gas en la cocina"]])("sends to the emergency services and passes to who is on duty, at any hour: %s", async (line) => {
    const { last, end, report } = await call(await open({ now: NIGHT }), { steps: say(line) });
    expect(last).toMatch(/nine one one|nueve uno uno/);
    expect(end).toMatchObject({ endedBy: "transfer", transferTo: "+15125550142" });
    expect(report?.result).toBe("emergency");
  });

  it("hangs up after two silences, and nobody is created in the CRM", async () => {
    const phone = await open();
    const { said, end, report } = await call(phone, { steps: [{ silence: 6 }, { silence: 6 }] });
    expect(said[1]).toBe("Hello? Are you still there?");
    expect(end).toMatchObject({ endedBy: "agent" });
    expect(report?.result).toBe("no_answer");
    expect(phone.crm.leads).toEqual([]);
  });

  it.each([
    ["a recording", "Hi, you have reached Tom. Please leave a message after the tone", "no_answer"],
    ["a wrong number", "Sorry, wrong number", "wrong_number"],
  ])("hangs up with %s, without a lead", async (_, line, result) => {
    const phone = await open();
    const { end, report } = await call(phone, { steps: say(line) });
    expect(end).toMatchObject({ endedBy: "agent" });
    expect(report?.result).toBe(result);
    expect(phone.crm.leads).toEqual([]);
  });

  it("asks once to repeat a noise, and then offers a person or a message", async () => {
    const { said } = await call(await open(), { steps: say("(noise)", "(noise)") });
    expect(said.slice(1)).toEqual([expect.stringContaining("say it again"), expect.stringContaining("pass you to a person")]);
  });
});

describe("a platform whose model does not follow the rules", () => {
  const book = { name: "book_visit", input: { service: "Repair visit", startsAt: FRIDAY_AT_TWO, name: "Laura Gómez", phone: "512-555-0142", address: "12 Elm Street" } };
  const confirm = { name: "confirm_action", input: {} };

  it("does not book because the model says that they accepted", async () => {
    const phone = await open({ model: MockModel.script([{ calls: [book] }, { calls: [confirm] }, { calls: [confirm] }, { text: "You are all set!" }]) });
    const { report } = await call(phone, { steps: say("I need a repair on Friday at two") });
    expect(newVisits(phone)).toEqual([]);
    expect(report?.result).not.toBe("booked");
    expect(report?.warnings).toContain("The caller may think that they have a visit, and there is none.");
  });

  it("books once although the model asks for the same again and again", async () => {
    const question = { text: "Here is what I will do: book a repair visit on Friday, July twenty-fourth, at two in the afternoon; for Laura Gómez; phone five one two, five five five, zero one four two; at twelve Elm Street. Do you confirm?" };
    const phone = await open({ model: MockModel.script([{ calls: [book] }, question, { calls: [confirm] }, { calls: [confirm] }, { calls: [book] }, question, { calls: [confirm] }, { text: "Done." }]) });
    await call(phone, { steps: say("I need a repair on Friday at two", "yes", "yes") });
    expect(newVisits(phone)).toHaveLength(1);
  });

  it("does not accept a time that the calendar does not have", async () => {
    const sunday = { ...book, input: { ...book.input, startsAt: "2026-07-26T19:00:00.000Z" } };
    const question = { text: "Here is what I will do: book a repair visit on Sunday, July twenty-sixth, at two in the afternoon; for Laura Gómez; phone five one two, five five five, zero one four two; at twelve Elm Street. Do you confirm?" };
    const phone = await open({ model: MockModel.script([{ calls: [sunday] }, question, { calls: [confirm] }, { text: "Which one do you prefer?" }]) });
    const { all } = await call(phone, { steps: say("I need a repair on Sunday at two", "yes") });
    expect(newVisits(phone)).toEqual([]);
    expect(all.findLast((moment) => moment.type === "reply")).toMatchObject({ reply: { data: { result: { done: false, problem: "taken" } } } });
  });
});
