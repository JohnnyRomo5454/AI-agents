import type { CalendarRules } from "@ai-agents/connectors";
import type { Language, TenantId, ToolContext } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { memoryAttempts, MemoryCrm } from "@ai-agents/support/bright-home";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { BRIGHT_HOME, brightHomeCalendar, brightHomeServices, LATE_CHANGE, STARTS_BETWEEN, TIME_ZONE } from "../bright-home/index.ts";
import { MARCUS, NOW, openCalendar, RAMONA } from "../demo/world.ts";
import { createCallTools, createReceptionistTools, createReceptionistVoice, type FoundTimes, type ReceptionistToolDeps, type VisitResult, type VisitsFound } from "../index.ts";

const FRIDAY_AT_TWO = "2026-07-24T19:00:00.000Z";
const LAURA = { service: "Repair visit", startsAt: FRIDAY_AT_TWO, name: "Laura Gómez", phone: "512-555-0142", address: "12 Elm Street" };

async function open({ rules, now = NOW, ...more }: { rules?: CalendarRules; now?: string } & Partial<ReceptionistToolDeps> = {}) {
  const clock = new ManualClock(now);
  const { calendar, marcus, ramona } = await openCalendar(clock, rules);
  const crm = new MemoryCrm();
  const tools = createReceptionistTools({ calendar, crm, clock, countAttempt: memoryAttempts(clock), timeZone: TIME_ZONE, services: brightHomeServices, startsBetween: STARTS_BETWEEN, lateChange: LATE_CHANGE, ...more });
  let keys = 0;
  const toolOf = (name: string) => {
    const tool = tools.find((one) => one.name === name);
    if (tool === undefined) throw new Error(`There is no ${name}`);
    return tool;
  };
  const use = async <T>(name: string, input: unknown, context: Partial<ToolContext> = {}): Promise<T> => {
    const tool = toolOf(name);
    return (await tool.run(tool.input.parse(input), { tenantId: BRIGHT_HOME, conversationId: "c1", runId: "r1", idempotencyKey: `k${++keys}`, clock, signal: new AbortController().signal, collections: ["public"], customerMessages: [], cite: () => 1, ...context })) as T;
  };
  return {
    clock, calendar, crm, marcus, ramona, use,
    describe: (name: string, input: unknown, language: Language = "en"): string => { const tool = toolOf(name); return tool.describe?.(tool.input.parse(input), language) ?? ""; },
    accepts: (name: string, input: unknown): boolean => toolOf(name).input.safeParse(input).success,
    find: (when: string, service = "Repair visit", not?: string[]) => use<FoundTimes>("find_times", { service, when, ...(not === undefined ? {} : { not }) }),
    book: (input: Partial<typeof LAURA> & { isAnotherVisit?: boolean } = {}, context?: Partial<ToolContext>) => use<VisitResult>("book_visit", { ...LAURA, ...input }, context),
    ofLaura: () => calendar.findBookings(BRIGHT_HOME, { phone: LAURA.phone }),
  };
}
const written = ({ options }: Pick<FoundTimes, "options">): string[] => options.map(({ date, time }) => `${date} ${time}`);

describe("texts about a visit", () => {
  it("are part of what they say yes to, and only for a business that sends them", async () => {
    const world = await open({ sendsTexts: true });
    expect(world.describe("book_visit", { ...LAURA, mayText: true })).toMatch(/12 Elm Street; and send you text messages about this visit$/);
    expect(world.describe("book_visit", { ...LAURA, mayText: true }, "es")).toMatch(/y escribirte mensajes de texto sobre esta visita$/);
    expect(world.describe("book_visit", { ...LAURA, mayText: false })).not.toContain("text");
    // A model that did not ask has to say it.
    expect(world.accepts("book_visit", LAURA)).toBe(false);
    const without = await open();
    expect(without.describe("book_visit", { ...LAURA, mayText: true })).not.toContain("text");
  });
});

describe("find_times", () => {
  it("offers three times at most, that are not all the same", async () => {
    const { match, options } = await (await open()).find("next week");
    expect(match).toBe("free");
    expect(written({ options })).toEqual(["2026-07-27 08:00", "2026-07-27 12:00", "2026-07-28 08:00"]);
  });

  it("gives only the one that they asked for when it is free", async () => {
    expect(await (await open()).find("Friday at two")).toMatchObject({ match: "exact", options: [{ startsAt: FRIDAY_AT_TWO, date: "2026-07-24", time: "14:00" }] });
  });

  it("gives the nearest ones when it is taken", async () => {
    // Marcus has the team from ten to twelve.
    const { match, options } = await (await open()).find("Thursday at eleven in the morning");
    expect(match).toBe("other_time");
    expect(written({ options }).every((option) => option.startsWith("2026-07-23"))).toBe(true);
  });

  it("does not offer again what they refused", async () => {
    const world = await open();
    const { options } = await world.find("Friday in the morning");
    const refused = options.map(({ startsAt }) => startsAt);
    const again = await world.find("Friday in the morning", "Repair visit", refused);
    expect(again.options.filter(({ startsAt }) => refused.includes(startsAt))).toEqual([]);
  });

  it("looks for another day when that one is closed or too far", async () => {
    const world = await open();
    expect(await world.find("Sunday")).toMatchObject({ match: "other_time", options: [{ date: "2026-07-27" }, {}, {}] });
    expect(await world.find("in December")).toMatchObject({ match: "none", options: [] });
  });

  it("asks morning or afternoon only to a business where both can be", async () => {
    const day = await open();
    expect(await day.find("tomorrow at three")).toMatchObject({ match: "exact", options: [{ time: "15:00" }] });
    const always = { ...brightHomeCalendar, hours: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((weekday) => [weekday, [{ from: "00:00", to: "24:00" }]])), lastStart: "23:00" };
    const night = await open({ rules: always, startsBetween: { from: "00:00", to: "23:00" } });
    expect(await night.find("tomorrow at three")).toEqual(expect.objectContaining({ match: "ask", problem: "morning_or_afternoon", options: [] }));
    expect(await night.find("mañana a las 3 de la madrugada")).toMatchObject({ match: "exact", options: [{ time: "03:00" }] });
  });

  it.each([
    ["yesterday", "past"],
    ["July fifty", "not_a_date"],
    ["Tuesday, July twenty-third", "mismatch"],
  ])("asks again for %s", async (when, problem) => {
    expect(await (await open()).find(when)).toMatchObject({ match: "ask", problem });
  });
});

describe("book_visit", () => {
  it("says everything before doing it, in the language of the call", async () => {
    const world = await open();
    expect(world.describe("book_visit", { ...LAURA, email: "laura@example.test" })).toBe("book a repair visit on Friday, July twenty-fourth, at two in the afternoon; for Laura Gómez; phone five one two, five five five, zero one four two; at 12 Elm Street; email L, A, U, R, A, at, example, dot, test");
    expect(world.describe("book_visit", LAURA, "es")).toBe("reservar una visita de reparación el viernes veinticuatro de julio a las dos de la tarde; a nombre de Laura Gómez; teléfono cinco uno dos, cinco cinco cinco, cero uno cuatro dos; en 12 Elm Street");
  });

  it("books the length of the service, once for each call and phone", async () => {
    const world = await open();
    const first = await world.book();
    expect(first).toMatchObject({ done: true, date: "2026-07-24", time: "14:00", code: expect.stringMatching(/^\d{6}$/) as string });
    // The same, asked in another way: the phone with its country code.
    expect(await world.book({ phone: "+1 (512) 555-0142" })).toEqual(first);
    expect(await world.book({ startsAt: "2026-07-24T21:00:00.000Z" })).toMatchObject({ done: false, problem: "already_booked", code: first.code, time: "14:00" });
    expect(await world.ofLaura()).toMatchObject([{ startsAt: FRIDAY_AT_TWO, endsAt: "2026-07-24T20:00:00.000Z", notes: "12 Elm Street" }]);
  });

  it("books a second one only when they ask for two, and again after cancelling", async () => {
    const world = await open();
    const first = await world.book();
    expect(await world.book({ startsAt: "2026-07-23T19:00:00.000Z", isAnotherVisit: true })).toMatchObject({ done: true });
    await world.use("cancel_visit", { code: first.code, phone: LAURA.phone, startsAt: FRIDAY_AT_TWO });
    expect(await world.book()).toMatchObject({ done: true });
    expect((await world.ofLaura()).filter(({ status }) => status === "confirmed")).toHaveLength(2);
  });

  it("gives the last time to one of two calls, and the next ones to the other", async () => {
    const world = await open();
    const results = await Promise.all(["c1", "c2"].map((conversationId, index) => world.book({ phone: `512-555-014${index}` }, { conversationId })));
    expect(results.map(({ done }) => done).sort()).toEqual([false, true]);
    const lost = results.find(({ done }) => !done);
    expect(lost).toMatchObject({ problem: "taken" });
    expect(lost?.options?.length).toBeGreaterThan(0);
    expect(lost?.options?.map(({ startsAt }) => startsAt)).not.toContain(FRIDAY_AT_TWO);
  });

  it.each([
    ["a time that was never free", { startsAt: "2026-07-26T19:00:00.000Z" }],
    ["a time that has passed", { startsAt: "2026-07-17T19:00:00.000Z" }],
  ])("does not book %s", async (_, change) => {
    const world = await open();
    expect(await world.book(change)).toMatchObject({ done: false, problem: "taken" });
    expect(await world.ofLaura()).toEqual([]);
  });

  it.each([{ phone: "0142" }, { phone: "the same" }, { name: " " }, { address: "" }, { service: "Pool cleaning" }, { startsAt: "Friday at two" }])("does not accept %o", async (change) => {
    expect((await open()).accepts("book_visit", { ...LAURA, ...change })).toBe(false);
  });

  it("hides nothing in what it reads", async () => {
    const world = await open();
    expect(world.describe("book_visit", { ...LAURA, name: "Laura\u200b\nGómez" })).toContain("; for Laura Gómez; ");
  });

  it("belongs to one business", async () => {
    const world = await open();
    await expect(world.book({}, { tenantId: "another" as TenantId })).rejects.toMatchObject({ name: "AppError" });
    expect(await world.ofLaura()).toEqual([]);
  });
});

describe("the visit of a customer", () => {
  const marcus = { phone: MARCUS.customerPhone, email: MARCUS.customerEmail };

  it("is shown with two proofs, whatever they are, and never with its contact", async () => {
    const world = await open();
    for (const proof of [marcus, { code: world.marcus.id, phone: marcus.phone }, { code: world.marcus.id, email: "MARCUS@example.test" }]) {
      const found = await world.use<VisitsFound>("check_visit", proof);
      expect(found).toMatchObject({ found: true, visits: [{ code: world.marcus.id, date: "2026-07-23", time: "10:00" }] });
      expect(JSON.stringify(found)).not.toMatch(/0171|marcus|Reed|Cedar/i);
    }
  });

  it("needs two, and the number that calls is not one", async () => {
    const world = await open();
    for (const proof of [{}, { phone: marcus.phone }, { code: world.marcus.id }, { email: marcus.email }]) {
      expect(world.accepts("check_visit", proof)).toBe(false);
      expect(world.accepts("cancel_visit", { ...proof, startsAt: world.marcus.startsAt })).toBe(false);
      expect(world.accepts("change_visit", { ...proof, startsAt: world.marcus.startsAt, newStartsAt: FRIDAY_AT_TWO })).toBe(false);
    }
  });

  it("answers the same when it does not exist and when it is of somebody else", async () => {
    const world = await open();
    const other = await world.use<VisitsFound>("check_visit", { code: world.marcus.id, phone: RAMONA.customerPhone });
    expect(other).toMatchObject({ found: false, visits: [] });
    expect(await world.use("check_visit", { code: "999999", phone: "512-555-0199" })).toEqual(other);
    expect(await world.use("check_visit", { phone: marcus.phone, email: RAMONA.customerEmail })).toEqual(other);
    expect(await world.use("check_visit", marcus, { tenantId: "another" as TenantId })).toEqual(other);
  });

  it("stops who guesses: by call, by code and by phone, also with the right answer", async () => {
    const world = await open();
    const guess = (index: number, conversationId: string) => world.use<VisitsFound>("check_visit", { code: world.marcus.id, phone: `512-555-02${10 + index}` }, { conversationId });
    for (let index = 0; index < 5; index++) await guess(index, "c1");
    expect(await world.use("check_visit", marcus)).toMatchObject({ found: false, problem: "too_many" });
    // The same code from other calls.
    for (let index = 5; index < 10; index++) await guess(index, `other-${index}`);
    expect(await world.use("check_visit", { code: world.marcus.id, phone: marcus.phone }, { conversationId: "new" })).toMatchObject({ problem: "too_many" });
    // The action itself counts too, and nothing moved.
    expect(await world.use("cancel_visit", { code: world.marcus.id, phone: marcus.phone, startsAt: world.marcus.startsAt }, { conversationId: "new" })).toMatchObject({ done: false, problem: "too_many" });
    world.clock.advance(60 * 60_000);
    expect(await world.use("check_visit", marcus)).toMatchObject({ found: true });
  });

  it("moves in one step, and stays as it was when the new time is taken", async () => {
    const world = await open();
    await world.book();
    const change = { ...marcus, startsAt: world.marcus.startsAt };
    expect(await world.use("change_visit", { ...change, newStartsAt: FRIDAY_AT_TWO })).toMatchObject({ done: false, problem: "taken", options: expect.any(Array) as unknown[] });
    expect(await world.calendar.findBookings(BRIGHT_HOME, marcus)).toMatchObject([{ startsAt: world.marcus.startsAt, status: "confirmed" }]);
    expect(await world.use("change_visit", { ...change, newStartsAt: "2026-07-27T19:00:00.000Z" })).toMatchObject({ done: true, code: world.marcus.id, date: "2026-07-27", time: "14:00" });
    // The length is the one of its service.
    expect(await world.calendar.findBookings(BRIGHT_HOME, marcus)).toMatchObject([{ endsAt: "2026-07-27T21:00:00.000Z" }]);
  });

  it("says the fee before a late change, and not before an early one", async () => {
    const world = await open();
    const late = { phone: RAMONA.customerPhone, email: RAMONA.customerEmail, startsAt: world.ramona.startsAt };
    expect(world.describe("cancel_visit", late)).toBe("cancel the visit on Monday, July twentieth, at four in the afternoon. It is short notice, so there is a fee of forty dollars");
    expect(world.describe("change_visit", { ...late, newStartsAt: FRIDAY_AT_TWO }, "es")).toContain("un cargo de cuarenta dólares");
    expect(world.describe("cancel_visit", { ...marcus, startsAt: world.marcus.startsAt })).not.toContain("fee");
  });

  it("does not touch one that has started, nor one that is cancelled", async () => {
    const world = await open();
    await world.use("cancel_visit", { ...marcus, startsAt: world.marcus.startsAt });
    expect(await world.use("change_visit", { ...marcus, startsAt: world.marcus.startsAt, newStartsAt: FRIDAY_AT_TWO })).toMatchObject({ done: false, problem: "already_cancelled" });
    world.clock.advance(8 * 60 * 60_000);
    expect(await world.use("cancel_visit", { phone: RAMONA.customerPhone, email: RAMONA.customerEmail, startsAt: world.ramona.startsAt })).toMatchObject({ done: false, problem: "passed" });
  });
});

describe("take_message", () => {
  it("creates one lead for each call, and a note for each message", async () => {
    const world = await open();
    const message = { about: "The key does not open", name: "Laura Gómez", phone: LAURA.phone };
    const first = await world.use<{ leadId: string }>("take_message", message);
    const second = await world.use<{ leadId: string }>("take_message", { ...message, phone: "512-555-0143", isUrgent: true });
    expect(second.leadId).toBe(first.leadId);
    expect(world.crm.leads).toMatchObject([{ firstName: "Laura", lastName: "Gómez", phone: LAURA.phone, source: "ai-agent:voice" }]);
    expect(world.crm.notes.map(({ body }) => body)).toEqual(["Message by phone from Laura Gómez, 512-555-0142: The key does not open", "URGENT. Message by phone from Laura Gómez, 512-555-0143: The key does not open"]);
  });

  it("asks for it in the language that the team reads, and otherwise with the words of the caller", () => {
    const asked = (teamLanguage?: Language): string => {
      const tool = createCallTools({ crm: new MemoryCrm(), ...(teamLanguage === undefined ? {} : { teamLanguage }) }).find(({ name }) => name === "take_message");
      const about = z.toJSONSchema(tool?.input as z.ZodType, { io: "input" }).properties?.about;
      return typeof about === "object" ? (about.description ?? "") : "";
    };
    expect(asked("es")).toContain("in Spanish even if they speak another language");
    expect(asked("en")).toContain("in English even if they speak another language");
    expect(asked()).toMatch(/^What they need, with their words\. .*the day and the place/);
  });
});

describe("the phone of a message", () => {
  const tool = createCallTools({ crm: new MemoryCrm() }).find(({ name }) => name === "take_message");
  const takes = (phone: string): boolean => tool?.input.safeParse({ about: "A deep cleaning on Friday", phone }).success === true;
  it.each(["604 555 0142", "(604) 555-0142", "1-604-555-0142", "+1 604 555 0142", "+503 2255 0142", "+593 99 555 0142"])("takes %s", (phone) => expect(takes(phone)).toBe(true));
  it.each(["1-800-999-34", "604 555 014", "555-0142", "1 604 555 01422", "+1 604 555 014"])("asks again for %s, which nobody could call", (phone) => expect(takes(phone)).toBe(false));
});

describe("what is heard", () => {
  const voice = createReceptionistVoice({ services: brightHomeServices, today: () => "2026-07-20" });
  const at = (date: string, time: string) => ({ date, time, startsAt: "x" });

  it("says the options as a person, and one question", () => {
    const found: FoundTimes = { match: "free", options: [at("2026-07-24", "08:00"), at("2026-07-24", "14:00"), at("2026-07-27", "08:00")] };
    expect(voice.find_times?.say(found, "en")).toBe("I have Friday, July twenty-fourth, at eight in the morning or at two in the afternoon; or Monday, July twenty-seventh, at eight in the morning. Which one do you prefer?");
    expect(voice.find_times?.say(found, "es")).toBe("Tengo el viernes veinticuatro de julio a las ocho de la mañana o a las dos de la tarde; o el lunes veintisiete de julio a las ocho de la mañana. ¿Cuál prefieres?");
  });

  it("repeats the code, digit by digit", () => {
    expect(voice.book_visit?.say({ done: true, code: "481927", ...at("2026-07-24", "14:00") }, "en")).toContain("Your code is four eight one, nine two seven. Again: four eight one, nine two seven.");
  });

  it.each(["taken", "already_booked", "not_found", "too_many", "already_cancelled", "passed"] as const)("never says that it is done when it is not: %s", (problem) => {
    for (const language of ["en", "es"] as const) {
      const said = voice.book_visit?.say({ done: false, problem, ...at("2026-07-24", "14:00") }, language) ?? "";
      expect(said).not.toBe("");
      expect(said).not.toMatch(/all set|is booked|^done|listo/i);
      expect(voice.book_visit?.note?.({}, { done: false, problem }, language)).toBeUndefined();
    }
  });

  it("is written down in the language of the team", () => {
    const visit = { done: true, code: "481927", service: "Deep cleaning", ...at("2026-07-24", "14:00") };
    const input = { name: "Laura Gómez", phone: "6045550142", address: "12 Elm Street" };
    expect(voice.book_visit?.note?.(input, visit, "en")?.done).toBe("Booked a deep cleaning for Laura Gómez: Friday, July 24 at 2:00 PM, at 12 Elm Street. Code 481927.");
    expect(voice.book_visit?.note?.(input, visit, "es")?.done).toBe("Reservó una limpieza profunda para Laura Gómez: viernes 24 de julio a las 2:00 p. m., en 12 Elm Street. Código 481927.");
    expect(voice.change_visit?.note?.(input, visit, "es")?.done).toBe("Movió la visita 481927. Ahora es viernes 24 de julio a las 2:00 p. m.");
    expect(voice.take_message?.note?.({ about: "Una cotización.", isUrgent: true }, { leadId: "l1" }, "es")).toMatchObject({ done: 'Dejó un recado: "Una cotización".', nextStep: "Llámale ahora: dijo que es urgente.", leadId: "l1" });
    expect(voice.end_call?.note?.({ reason: "selling" }, { reason: "selling" }, "es")).toEqual({ result: "wrong_number", done: "Querían vender algo." });
  });
});
