import { MockModel } from "@ai-agents/models";
import { describe, expect, it } from "vitest";
import { createWorld, type World } from "./world.ts";

const agentTexts = async (world: World): Promise<string[]> => {
  const [conversation] = await world.conversations();
  const messages = await world.messagesOf(conversation?.id ?? "");
  return messages.filter(({ author }) => author === "agent").map(({ text }) => text);
};

const PHONE = "15125550142";
const OVEN = "How much is the oven cleaning?";

/** A model that says these sentences each time it is asked. */
const scripted = (sentences: readonly string[]) => MockModel.script([{ text: sentences.join("") }, { text: sentences.join("") }]);

describe("the same thing arrives several times", () => {
  it("saves one message and sends one reply when a webhook is delivered 5 times at once", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    const delivery = world.whatsapp.webhook([{ id: "wamid.A", from: PHONE, at: world.clock.now(), text: OVEN }]);

    const answers = await Promise.all(Array.from({ length: 5 }, () => whatsapp(delivery)));
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
    await world.run();

    const [conversation, ...others] = await world.conversations();
    expect(others).toEqual([]);
    expect((await world.messagesOf(conversation?.id ?? "")).map(({ author }) => author)).toEqual(["customer", "agent"]);
    expect(world.whatsapp.sent).toEqual([{ to: PHONE, text: "Oven cleaning: $38", buttons: [] }]);
  });

  it("does not open a new conversation when an old delivery comes again after it was closed", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    const delivery = world.whatsapp.webhook([{ id: "wamid.A", from: PHONE, at: world.clock.now(), text: OVEN }]);
    await whatsapp(delivery);
    await world.run();
    const [conversation] = await world.conversations();
    const staff = await world.staff();
    await staff.post(`/v1/conversations/${conversation?.id}/close`);

    await whatsapp(delivery);
    await world.run();

    expect(await world.conversations()).toHaveLength(1);
    expect(world.whatsapp.sent).toHaveLength(1);
  });

  it("opens one conversation for several first messages that arrive at once", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    const at = world.clock.now();

    const answers = await Promise.all(
      Array.from({ length: 6 }, (_, n) => whatsapp(world.whatsapp.webhook([{ id: `wamid.${n}`, from: PHONE, at, text: OVEN }]))),
    );
    await world.run();

    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 200]);
    const [conversation, ...others] = await world.conversations();
    expect(others).toEqual([]);
    expect((await world.messagesOf(conversation?.id ?? "")).filter(({ author }) => author === "customer")).toHaveLength(6);
  });

  it("answers once a widget that sends the same message 5 times", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();

    await Promise.all(Array.from({ length: 5 }, () => visitor.say("m1", OVEN)));
    await world.run();

    expect((await visitor.conversation()).messages.map(({ author }) => author)).toEqual(["customer", "agent"]);
    expect(world.model.requests).toHaveLength(2);
  });
});

describe("messages out of order and in pieces", () => {
  it("reads them in the order they were written, and answers them together", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    const first = world.clock.now();
    world.clock.advance(1000);
    const second = world.clock.now();

    await whatsapp(world.whatsapp.webhook([{ id: "wamid.2", from: PHONE, at: second, text: "of the oven cleaning?" }]));
    await whatsapp(world.whatsapp.webhook([{ id: "wamid.1", from: PHONE, at: first, text: "What is the price" }]));
    await world.run();

    const asked = world.model.requests[0]?.messages.at(-1);
    expect(asked).toEqual({ role: "user", parts: [{ type: "text", text: "What is the price\nof the oven cleaning?" }] });
    expect(world.whatsapp.sent).toHaveLength(1);
  });

  it("waits while somebody keeps writing, but not forever", async () => {
    const world = await createWorld({ debounceMs: 1500, maxWaitMs: 5000 });
    const visitor = await world.visitor();

    for (let n = 1; n <= 8; n++) {
      await visitor.say(`m${n}`, "How much is the oven");
      await world.run(1000);
    }

    expect((await visitor.conversation()).messages.filter(({ author }) => author === "agent").length).toBeGreaterThanOrEqual(1);
  });
});

describe("a message that arrives while the agent is answering", () => {
  it("starts again with both when nothing was done or shown yet", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    let once = true;
    world.model.before = async () => {
      if (!once) return;
      once = false;
      await whatsapp(world.whatsapp.webhook([{ id: "wamid.2", from: PHONE, at: world.clock.now(), text: "and can I cancel a visit?" }]));
    };
    await whatsapp(world.whatsapp.webhook([{ id: "wamid.1", from: PHONE, at: world.clock.now(), text: OVEN }]));
    await world.run();
    await world.run();

    expect(world.whatsapp.sent).toHaveLength(1);
    expect(world.model.requests.at(-1)?.messages.findLast(({ role }) => role === "user")).toEqual({
      role: "user",
      parts: [{ type: "text", text: `${OVEN}\nand can I cancel a visit?` }],
    });
  });

  it("finishes the answer after a booking was made, and gives the new message its own", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", "I want to book a visit at 9");
    await world.run();

    let once = true;
    world.model.before = async (request) => {
      // The second call of the run: the booking was already made.
      if (!once || request.messages.at(-1)?.role !== "tool") return;
      once = false;
      await visitor.say("m3", OVEN);
    };
    await visitor.say("m2", "yes");
    await world.run();
    await world.run();

    expect(world.booked).toHaveLength(1);
    expect((await visitor.conversation()).messages.filter(({ author }) => author === "agent").map(({ text }) => text.slice(0, 20))).toEqual([
      "Here is what I will ",
      "Your visit is booked",
      "Oven cleaning: $38 [",
    ]);
  });

  it("does not take back a sentence that the visitor of the web already read", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    world.model.inner = scripted(["We are open. ", "Ask me anything."]);
    let written = "";
    let once = true;
    world.model.after = async (event) => {
      written += event.type === "text" ? event.delta : "";
      // By now the first sentence was checked and shown.
      if (!once || !written.includes("Ask me")) return;
      once = false;
      await visitor.say("m2", "and on Sundays?");
    };
    await visitor.say("m1", "Are you open?");
    await world.run();
    await world.run();

    const texts = (await visitor.conversation()).messages.map(({ text }) => text);
    expect(texts).toEqual(["Are you open?", "and on Sundays?", "We are open. Ask me anything.", "We are open. Ask me anything."]);
  });
});

describe("a send that fails after the answer was written", () => {
  it("is tried again without calling the model again", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    world.whatsapp.failNext({ throws: "refused" }, { status: 500, body: {} });
    await whatsapp(world.whatsapp.webhook([{ id: "wamid.A", from: PHONE, at: world.clock.now(), text: OVEN }]));
    await world.run();
    const calls = world.model.requests.length;
    expect(world.whatsapp.sent).toEqual([]);

    for (let attempt = 0; attempt < 3; attempt++) await world.run(120_000);

    expect(world.whatsapp.sent.map(({ text }) => text)).toEqual(["Oven cleaning: $38"]);
    expect(world.model.requests).toHaveLength(calls);
  });

  it("is not repeated when nobody knows if it arrived: a person is told to check", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    world.whatsapp.failNext({ throws: "timeout" });
    await whatsapp(world.whatsapp.webhook([{ id: "wamid.A", from: PHONE, at: world.clock.now(), text: OVEN }]));
    await world.run();
    await world.run(600_000);

    expect(world.whatsapp.sent).toEqual([]);
    expect(world.alerts.sent.map(({ title }) => title)).toEqual(["Check whether a message arrived by WhatsApp"]);
  });
});

describe("a server that stops in the middle of a send", () => {
  it("does not send it again: a person is told to check whether it arrived", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    world.whatsapp.failNext({ status: 500, body: {} });
    await whatsapp(world.whatsapp.webhook([{ id: "wamid.A", from: PHONE, at: world.clock.now(), text: OVEN }]));
    await world.run();
    const [conversation] = await world.conversations();
    // As a process that died after asking the provider and before writing what it answered.
    await world.runtime.storage.forServer(world.tenantId, async (_, server) => {
      for (const { messageId } of await server.deliveries.unsent(conversation?.id ?? "")) await server.deliveries.set(`send:${messageId}:0`, "sending");
    });

    await world.run(600_000);

    expect(world.whatsapp.sent).toEqual([]);
    expect(world.alerts.sent.map(({ title }) => title)).toEqual(["Check whether a message arrived"]);
  });
});

describe("outside the 24 hours of WhatsApp", () => {
  it("keeps the answer for a person instead of sending free text", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    await whatsapp(world.whatsapp.webhook([{ id: "wamid.A", from: PHONE, at: world.clock.now(), text: OVEN }]));
    // The server was down for more than a day.
    await world.run(25 * 60 * 60_000);

    const [conversation] = await world.conversations();
    const staff = await world.staff();
    const detail = (await (await staff.get(`/v1/conversations/${conversation?.id}`)).json()) as { unsent: { status: string }[] };
    expect(world.whatsapp.sent).toEqual([]);
    expect(detail.unsent.map(({ status }) => status)).toEqual(["held"]);
    expect(world.alerts.sent.map(({ title }) => title)).toEqual(["A message is waiting for a person to send it"]);
  });
});

describe("what cannot be read", () => {
  it.each([
    ["audio", { type: "audio", audio: { id: "1" } }, "audio"],
    ["a place", { type: "location", location: { latitude: 30, longitude: -97 } }, "location"],
  ])("answers kindly to %s, without the model", async (_, extra, word) => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    await whatsapp(world.whatsapp.webhook([{ id: "wamid.A", from: PHONE, at: world.clock.now(), extra }]));
    await world.run();

    expect(world.whatsapp.sent).toHaveLength(1);
    expect(world.whatsapp.sent[0]?.text.toLowerCase()).toContain(word);
    expect(world.model.requests).toEqual([]);
  });
});

describe("handing off to a person", () => {
  it("tells the team, and after a while tells them again and tells the customer the truth, once", async () => {
    const world = await createWorld({ handoffReminderMs: 600_000 });
    const visitor = await world.visitor();
    await visitor.say("m1", "I want to talk to a person");
    await world.run();
    expect((await visitor.conversation()).status).toBe("waiting_human");
    expect(world.alerts.sent).toHaveLength(1);

    await world.run(600_000);
    await world.run(600_000);

    expect(world.alerts.sent.map(({ title }) => title)).toEqual(["A conversation needs a person", "A conversation is still waiting for a person"]);
    expect((await agentTexts(world)).length).toBe(2);
  });

  it("does not remind anybody once a person took it", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", "I want to talk to a person");
    await world.run();
    const [conversation] = await world.conversations();
    const staff = await world.staff();
    await staff.post(`/v1/conversations/${conversation?.id}/take`);

    await world.run(3_600_000);

    expect(world.alerts.sent).toHaveLength(1);
    expect(await agentTexts(world)).toHaveLength(1);
  });
});

describe("while a person attends", () => {
  it("sends nothing of the agent when the person takes the conversation just before it answers", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    const staff = await world.staff();
    world.model.before = async () => {
      const [conversation] = await world.conversations();
      await staff.post(`/v1/conversations/${conversation?.id}/take`);
    };
    await whatsapp(world.whatsapp.webhook([{ id: "wamid.A", from: PHONE, at: world.clock.now(), text: OVEN }]));
    await world.run();
    await world.run(60_000);

    expect(world.whatsapp.sent).toEqual([]);
    expect(await agentTexts(world)).toEqual([]);
  });

  it("cancels what the agent wrote and had not left", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    world.whatsapp.failNext({ status: 500, body: {} });
    await whatsapp(world.whatsapp.webhook([{ id: "wamid.A", from: PHONE, at: world.clock.now(), text: OVEN }]));
    await world.run();
    const [conversation] = await world.conversations();
    const staff = await world.staff();

    await staff.post(`/v1/conversations/${conversation?.id}/take`);
    await world.run(600_000);

    expect(world.whatsapp.sent).toEqual([]);
  });

  it("sends what the person writes once, stays silent, and goes on when the conversation comes back", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    const say = (id: string, text: string) => whatsapp(world.whatsapp.webhook([{ id, from: PHONE, at: world.clock.now(), text }]));
    await say("wamid.1", "I want to talk to a person");
    await world.run();
    const [conversation] = await world.conversations();
    const path = `/v1/conversations/${conversation?.id}`;
    const staff = await world.staff();
    await staff.post(`${path}/take`);

    await say("wamid.2", OVEN);
    await world.run();
    const reply = () => staff.post(`${path}/reply`, { text: "Hi, I am Sam." }, { "idempotency-key": "reply-1" });
    expect([(await reply()).status, (await reply()).status]).toEqual([202, 202]);
    await world.run();
    expect(world.whatsapp.sent.map(({ text }) => text)).toEqual(["A person from the team will write to you here.", "Hi, I am Sam."]);

    await staff.post(`${path}/release`);
    await world.run();
    expect(world.whatsapp.sent).toHaveLength(2);
    await say("wamid.3", "Can I cancel a visit?");
    await world.run();
    expect(world.whatsapp.sent.at(-1)?.text).toContain("24 hours");
    const read = JSON.stringify(world.model.requests.at(-1)?.messages);
    expect(read).toContain("Hi, I am Sam.");
    expect(read).toContain(OVEN);
  });

  it("shows the visitor of the web what the person writes", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", "I want to talk to a person");
    await world.run();
    const [conversation] = await world.conversations();
    const staff = await world.staff();
    await staff.post(`/v1/conversations/${conversation?.id}/take`);
    await staff.post(`/v1/conversations/${conversation?.id}/reply`, { text: "Hi, I am Sam." }, { "idempotency-key": "r1" });
    await world.run();

    const { status, messages } = await visitor.conversation();
    expect([status, messages.at(-1)?.author, messages.at(-1)?.text]).toEqual(["human", "staff", "Hi, I am Sam."]);
    const events = await world.runtime.storage.forServer(world.tenantId, (_, server) => server.events.after(conversation?.customer.channelUserId ?? "", "support", 0, 50));
    expect(events.filter(({ type }) => type === "message").at(-1)?.data).toMatchObject({ author: "staff" });
  });

  it("does not let a reply go to a conversation that nobody took", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", OVEN);
    await world.run();
    const [conversation] = await world.conversations();
    const staff = await world.staff();

    const response = await staff.post(`/v1/conversations/${conversation?.id}/reply`, { text: "Hi" }, { "idempotency-key": "k" });

    expect(response.status).toBe(409);
  });
});

describe("an approval of the team", () => {
  it("runs what was asked once, when it is approved from the API", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", "I want a refund of 30");
    await world.run();
    const [conversation] = await world.conversations();
    const pending = conversation?.pendingApproval;
    expect(pending?.by).toBe("staff");
    expect(world.alerts.sent.map(({ title }) => title)).toContain("Something waits for your approval");

    const staff = await world.staff();
    const path = `/v1/conversations/${conversation?.id}/approvals/${pending?.id}`;
    expect((await staff.post(path, { approved: true })).status).toBe(202);
    expect((await staff.post(path, { approved: false })).status).toBe(409);
    await world.run();

    expect((await world.conversations())[0]?.pendingApproval).toBeUndefined();
    expect(world.lines.filter((line) => line.includes('"tool":"refund"') && line.includes('"level":"error"'))).toEqual([]);
    const trace = await world.runtime.storage.forTenant(world.tenantId, (store) => store.history.recent(conversation?.id ?? "", 10));
    expect(JSON.stringify(trace)).toContain('\\"refunded\\":true');
    expect((await staff.post(path, { approved: true })).status).toBe(409);
  });
});

describe("the other channels", () => {
  it("shows yes and no as buttons, and a pressed button books the visit", async () => {
    const world = await createWorld();
    const { telegram } = await world.providers();
    await telegram(world.telegram.update(1, 42, world.clock.now(), { text: "I want to book a visit at 9" }));
    await world.run();
    expect(world.telegram.sent[0]?.buttons).toEqual(["Yes", "No"]);

    const pressed = await telegram(world.telegram.press(2, 42, "Yes"));
    await world.run();

    expect(await pressed.json()).toMatchObject({ method: "answerCallbackQuery" });
    expect(world.booked).toHaveLength(1);
  });
});
