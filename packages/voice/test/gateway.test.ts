import { describe, expect, it } from "vitest";
import { ASKED, BOOK, bookings, createWorld, phone, QUESTION, YES } from "./helpers.ts";

const told = [...ASKED, QUESTION];

describe("a yes by phone", () => {
  it("answers with the name that was asked for, also when something else ran", async () => {
    const call = phone(createWorld());
    await call.start();
    expect(await call.ask(BOOK, ASKED)).toMatchObject({ tool: "book" });
    expect(await call.ask({ tool: "find_times", input: {} }, [...ASKED, QUESTION, "caller: Wait, I smell gas in my kitchen"])).toMatchObject({ tool: "find_times", data: { status: "emergency" } });
  });

  it("asks aloud, in words, and books after the yes", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.start();
    const asked = await call.ask(BOOK, ASKED);
    expect(asked.speech).toBe("Here is what I will do: book Tuesday, July twenty-first at three in the afternoon for Laura Gómez. Do you confirm?");
    expect(asked.data).toMatchObject({ status: "waiting_for_their_yes" });
    expect(bookings(world)).toBe(0);
    const done = await call.ask(YES, [...told, "caller: Yes, please"]);
    expect(done).toMatchObject({ speech: "It is booked at 15:00.", data: { status: "done", result: { booked: true } } });
    expect(bookings(world)).toBe(1);
  });

  it.each([
    ["the caller interrupted before the hour", ["agent: Here is what I will do: book Tuesday, July twenty-first", "caller: Yes yes"]],
    ["the model read another hour", ["agent: So, Tuesday, July twenty-first at four in the afternoon. Do you confirm?", "caller: Yes"]],
    ["the model did not read it", ["agent: Shall I go on?", "caller: Yes"]],
    ["nobody said anything after the question", [QUESTION.slice(0)]],
  ])("does nothing when %s, and it can still be done after reading it well", async (_, lines) => {
    const world = createWorld();
    const call = phone(world);
    await call.ask(BOOK, ASKED);
    const reply = await call.ask(YES, [...ASKED, ...lines]);
    expect(reply.data).not.toMatchObject({ status: "done" });
    expect(bookings(world)).toBe(0);
    const again = await call.ask(YES, [...ASKED, ...lines, QUESTION, "caller: Yes"]);
    expect(again.data).toMatchObject({ status: "done" });
    expect(bookings(world)).toBe(1);
  });

  it.each(["No, thanks", "Yes, but at four", "How long does it take?", "Wait"])("does not book after %o", async (answer) => {
    const world = createWorld();
    const call = phone(world);
    await call.ask(BOOK, ASKED);
    expect((await call.ask(YES, [...told, `caller: ${answer}`])).data).toMatchObject({ status: "not_done" });
    // An older question is over: a yes to another thing does not wake it up.
    expect((await call.ask(YES, [...told, `caller: ${answer}`, "agent: Anything else?", "caller: Yes"])).data).toMatchObject({ status: "not_done" });
    expect(bookings(world)).toBe(0);
  });

  it("does not take a yes from before the question", async () => {
    const world = createWorld();
    const call = phone(world);
    const lines = ["agent: Do you want a cleaning?", "caller: Yes, tomorrow at three"];
    await call.ask(BOOK, lines);
    expect((await call.ask(YES, lines)).data).not.toMatchObject({ status: "done" });
    expect((await call.ask(BOOK, lines)).data).not.toMatchObject({ status: "done" });
    expect(bookings(world)).toBe(0);
  });

  it("does not take a yes without a transcript, because nobody can check it", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.ask(BOOK, undefined);
    expect((await call.ask(YES, undefined)).data).toMatchObject({ status: "not_done" });
    expect(bookings(world)).toBe(0);
  });

  it("does not book something else with the yes of the first one", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.ask(BOOK, ASKED);
    const other = await call.ask({ tool: "book", input: { time: "17:00" } }, [...told, "caller: Yes"]);
    expect(other.data).toMatchObject({ status: "waiting_for_their_yes" });
    expect(other.speech).toContain("five in the afternoon");
    expect(bookings(world)).toBe(0);
  });

  it("works in Spanish", async () => {
    const world = createWorld();
    const call = phone(world);
    const lines = ["agent: Hola", "caller: Quiero una limpieza para mañana a las tres de la tarde"];
    const asked = await call.ask(BOOK, lines);
    expect(asked.speech).toContain("a las tres de la tarde");
    const done = await call.ask(YES, [...lines, `agent: ${asked.speech}`, "caller: Sí, por favor"]);
    expect(done.data).toMatchObject({ status: "done" });
  });
});

describe("requests that repeat", () => {
  it("gives the same answer to the same request, at once or later, and acts once", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.ask(BOOK, ASKED);
    const yes = [...told, "caller: Yes"];
    const [first, second] = await Promise.all([call.ask(YES, yes, "same"), call.ask(YES, yes, "same")]);
    expect(second).toEqual(first);
    expect(await call.ask(YES, yes, "same")).toEqual(first);
    expect(await call.ask(YES, yes, "same", world.createGateway())).toEqual(first);
    expect(first.data).toMatchObject({ status: "done" });
    expect(bookings(world)).toBe(1);
  });

  it("does not book twice when the model asks for the same again with another id", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.ask(BOOK, ASKED);
    await call.ask(YES, [...told, "caller: Yes"]);
    for (const request of [YES, BOOK, YES]) await call.ask(request, [...told, "caller: Yes"]);
    await call.ask(BOOK, [...told, "caller: Yes", "agent: It is booked", "caller: Yes, great"]);
    expect(bookings(world)).toBe(1);
  });

  it("does not act in two processes at once", async () => {
    const world = createWorld({ run: { take_message: () => new Promise((resolve) => setTimeout(() => resolve({ taken: true }), 60)) } });
    const call = phone(world);
    const other = world.createGateway({ wait: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 20))), options: { answerWithinMs: 5000 } });
    const message = { tool: "take_message", input: { text: "hi" } };
    const [first, second] = await Promise.all([call.ask(message, ASKED, "same"), call.ask(message, ASKED, "same", other)]);
    await other.idle();
    expect(first.data).toMatchObject({ status: "done" });
    expect(second.data).toMatchObject({ status: "still_running" });
    expect(await call.ask(message, ASKED, "same", other)).toEqual(first);
    expect(world.ran).toHaveLength(1);
  });

  it("says that nobody knows when the process died in the middle, and does not do it again", async () => {
    let fail = true;
    const world = createWorld();
    const { store } = world;
    const finish = store.finish.bind(store);
    store.finish = (...args) => (fail ? Promise.reject(new Error("The process died")) : finish(...args));
    const call = phone(world);
    const message = { tool: "take_message", input: { text: "hi" } };
    await expect(call.ask(message, ASKED, "same")).rejects.toThrow("died");
    fail = false;
    world.clock.advance(60_000);
    expect((await call.ask(message, ASKED, "same", world.createGateway())).data).toMatchObject({ status: "done" });
    expect(world.ran).toHaveLength(1);
  });
});

describe("answering in time", () => {
  /** The caller waits only until `stop`. */
  function slow() {
    const gate = Promise.withResolvers<unknown>();
    const patience = { isOver: false };
    const world = createWorld({ run: { find_times: () => gate.promise }, deps: { wait: () => (patience.isOver ? Promise.resolve() : new Promise(() => undefined)) } });
    return { world, gate, patience };
  }

  it("asks the caller to wait, and gives the result to whoever asks again, once", async () => {
    const { world, gate, patience } = slow();
    const call = phone(world);
    const find = { tool: "find_times", input: { when: "tomorrow" } };
    patience.isOver = true;
    const first = await call.ask(find, ASKED);
    expect(first).toMatchObject({ speech: "One moment, please. I'm still checking.", data: { status: "still_running" } });
    gate.resolve({ options: ["15:00"] });
    await world.gateway.idle();
    patience.isOver = false;
    const second = await call.ask(find, [...ASKED, `agent: ${first.speech}`]);
    expect(second).toMatchObject({ speech: "There is time at three.", data: { status: "done" } });
    expect(world.ran).toHaveLength(1);
    // Later it is another question, and the times may be others.
    await call.ask(find, [...ASKED, "agent: There is time at three", "caller: Sorry, what did you say?"]);
    expect(world.ran).toHaveLength(2);
  });

  it("does not say that something slow is done, and writes it down when it ends", async () => {
    const gate = Promise.withResolvers<unknown>();
    const world = createWorld({ run: { book: () => gate.promise }, deps: { wait: async () => undefined, options: { answerWithinMs: 1 } } });
    const call = phone(world);
    const quick = world.createGateway({ wait: () => new Promise(() => undefined) });
    await call.ask(BOOK, ASKED, undefined, quick);
    const lines = [...told, "caller: Yes"];
    const waiting = await call.ask(YES, lines, undefined, quick === world.gateway ? quick : world.gateway);
    expect(waiting.data).toMatchObject({ status: "still_running" });
    const ended = call.end([...lines, `agent: ${waiting.speech}`]);
    gate.resolve({ booked: true, time: "15:00" });
    await ended;
    await world.gateway.idle();
    const { report } = await call.record();
    expect(report).toMatchObject({ result: "booked", done: ["Booked at 15:00 for Laura Gómez."] });
    expect(report?.nextSteps.join(" ")).toContain("The call ended before they heard the result");
    expect(bookings(world)).toBe(1);
  });
});

describe("a person", () => {
  it("receives the call when the desk is open", async () => {
    const call = phone(createWorld());
    const reply = await call.ask({ tool: "find_times", input: { when: "tomorrow" } }, ["agent: Hi", "caller: I want to talk to a person"]);
    expect(reply).toMatchObject({ transferTo: "+15125550100", speech: "I'm passing you to a person now. Please stay on the line." });
  });

  it("when it is closed, the agent offers to take a message, and can take it", async () => {
    const world = createWorld({ isOpen: false });
    const call = phone(world);
    const lines = ["agent: Hola", "caller: Quiero hablar con una persona"];
    const reply = await call.ask({ tool: "request_human", input: { reason: "customer_asked", summary: "" } }, lines);
    expect(reply.transferTo).toBeUndefined();
    expect(reply.speech).toContain("Puedo tomar un recado");
    const taken = await call.ask({ tool: "take_message", input: { text: "Call me" } }, [...lines, `agent: ${reply.speech}`, "caller: Bueno, que me llame una persona"]);
    expect(taken.data).toMatchObject({ status: "done" });
  });

  it.each(["I smell gas in the kitchen", "Hay una fuga de gas", "My husband is bleeding", "The kitchen is on fire!"])("%o goes first, whatever the model asked for", async (said) => {
    const world = createWorld({ isOpen: false });
    const call = phone(world);
    const reply = await call.ask(BOOK, ["agent: Hi", `caller: ${said}`]);
    expect(reply.transferTo).toBe("+15125550142");
    expect(reply.speech).toMatch(/nine one one|nueve uno uno/);
    expect(world.ran).toHaveLength(0);
    await call.end(["agent: Hi", `caller: ${said}`], "transfer");
    expect((await call.record()).report).toMatchObject({ result: "emergency" });
  });

  it.each(["Do you repair gas leaks?", "There is no gas leak, I want a cleaning", "My mother got hurt last week"])("%o is not an emergency now", async (said) => {
    const world = createWorld();
    const reply = await phone(world).ask({ tool: "find_times", input: { when: "tomorrow" } }, ["agent: Hi", `caller: ${said}`]);
    expect(reply.speech).not.toMatch(/nine one one/);
  });

  it("the model can also report what the words do not say", async () => {
    const reply = await phone(createWorld()).ask({ tool: "report_emergency", input: {} }, ["agent: Hi", "caller: The thing in the wall is hissing and we feel dizzy"]);
    expect(reply).toMatchObject({ transferTo: "+15125550142", data: { status: "emergency" } });
  });

  it("an emergency in the middle of a question is not a yes", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.ask(BOOK, ASKED);
    const lines = [...told, "caller: Wait, I smell gas"];
    expect((await call.ask(YES, lines)).transferTo).toBe("+15125550142");
    expect((await call.ask(YES, [...lines, "agent: Hang up and call nine one one", "caller: Yes"])).data).not.toMatchObject({ status: "done" });
    expect(bookings(world)).toBe(0);
  });
});

describe("what a business attends at any hour without being a danger", () => {
  const LEAK = ["agent: Hi", "caller: Water is coming in through my roof", "agent: I see. What is the address?", "caller: 412 Elm Street, I want to talk to somebody"];
  const PERSON = { tool: "request_human", input: { reason: "customer_asked", summary: "Water comes in" } };
  const onDuty = { phone: "+15125550142", alsoFor: (said: string) => /water is coming in/i.test(said) };

  it("goes to who is on duty when the office is closed, and the same request gets the same answer", async () => {
    const world = createWorld({ isOpen: false, deps: { onDuty } });
    const call = phone(world);
    const reply = await call.ask(PERSON, LEAK, "same");
    expect(reply).toMatchObject({ transferTo: "+15125550142", data: { status: "passing_to_a_person" } });
    expect(await call.ask(PERSON, LEAK, "same")).toEqual(reply);
    await call.end(LEAK, "transfer");
    expect((await call.record()).report).toMatchObject({ result: "handed_off", nextSteps: [] });
  });

  it("goes to the office while it is open", async () => {
    expect(await phone(createWorld({ deps: { onDuty } })).ask(PERSON, LEAK)).toMatchObject({ transferTo: "+15125550100" });
  });

  it("does not wake anybody up for something else", async () => {
    const world = createWorld({ isOpen: false, deps: { onDuty } });
    const reply = await phone(world).ask(PERSON, ["agent: Hi", "caller: I want to talk to a person about my bill"]);
    expect(reply.transferTo).toBeUndefined();
    expect(reply.data).toMatchObject({ status: "nobody_is_there" });
  });
});

describe("events out of order", () => {
  it("tells the CRM who called when the start of the call arrives after its end", async () => {
    const world = createWorld();
    const call = phone(world);
    await call.end(["agent: Hi", "caller: I want a cleaning"]);
    expect(world.crm.leads.size).toBe(0);

    await call.start();
    await call.start();

    expect([...world.crm.leads.values()].map(({ phone: number }) => number)).toEqual(["+15125550177"]);
    expect(world.crm.notes.size).toBe(1);
  });
});

describe("limits", () => {
  it("stops a model that does not stop", async () => {
    const world = createWorld({ deps: { options: { maxRequests: 3 } } });
    const call = phone(world);
    for (const when of ["monday", "tuesday", "friday"]) await call.ask({ tool: "find_times", input: { when } }, ASKED);
    const reply = await call.ask({ tool: "find_times", input: { when: "sunday" } }, ASKED);
    expect(reply).toMatchObject({ transferTo: "+15125550100" });
    expect(world.ran).toHaveLength(3);
  });

  it("does not run what the agent does not have, nor explain it to the caller", async () => {
    const world = createWorld();
    const reply = await phone(world).ask({ tool: "delete_everything", input: {} }, ASKED);
    expect(reply).toMatchObject({ speech: "", data: { status: "not_done" } });
    expect(world.ran).toHaveLength(0);
  });

  it("never logs what was said nor a phone", async () => {
    const world = createWorld({ run: { find_times: () => Promise.reject(new Error("broken for 512-555-0142")) } });
    const call = phone(world);
    await call.start("+15125550177");
    await call.ask({ tool: "find_times", input: { when: "tomorrow" } }, ["agent: Hi", "caller: I am Laura, 512-555-0142"]);
    expect(world.logs.join("\n")).not.toMatch(/512-?555|Laura/);
  });
});
