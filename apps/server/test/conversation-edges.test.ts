/** Cases at the edge of a conversation. */
import { FakeWhatsApp } from "@ai-agents/channels/testing";
import { AppError, type TenantId } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { exampleBusiness } from "../demo/example.ts";
import { connectChannel, seedDemo } from "../src/index.ts";
import { createWorld, SITE, START } from "./world.ts";

const last = <T>(items: readonly T[]): T | undefined => items.at(-1);

describe("what the browser can read of a refusal", () => {
  it("lets the widget know that its token ended, and not only that something failed", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    world.clock.advance(world.runtime.settings.visitorTokenMs + 1000);

    const response = await world.request("/v1/widget/conversation", { headers: { authorization: `Bearer ${visitor.token}`, origin: SITE } });

    expect(response.status).toBe(401);
    // Without it the browser hides the answer, and an old token looks the same as a server that is down.
    expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
  });

  it("also when there are too many requests, or the body is wrong or too large", async () => {
    const world = await createWorld({ limits: { ipPerMinute: 2, visitorPerMinute: 20, tenantPerMinute: 600, loginsPerMinute: 10 } });
    const open = (body: unknown) => world.request("/v1/widget/session", world.json(body, { origin: SITE }));
    const answers = [await open({}), await open({ key: "x".repeat(70_000) }), await open({ key: "a" }), await open({ key: "a" }), await open({ key: "a" })];
    expect(answers.map(({ status }) => status)).toEqual([400, 413, 401, 401, 429]);
    for (const answer of answers) expect(answer.headers.get("access-control-allow-origin")).toBe(SITE);
  });
});

describe("a confirmation that was waiting when a person took over", () => {
  it("is not given by a yes that answers the person", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    const staff = await world.staff();
    await visitor.say("m1", "I want to book a visit at 9");
    await world.run();
    const [conversation] = await world.conversations();
    const path = `/v1/conversations/${conversation?.id ?? ""}`;
    await staff.post(`${path}/take`);
    await staff.post(`${path}/reply`, { text: "Hi! Is it a big house? Shall I pass you back to the assistant?" }, { "idempotency-key": "r1" });
    await world.run();
    await staff.post(`${path}/release`);

    await visitor.say("m2", "Yes");
    await world.run();

    expect(world.booked).toEqual([]);
    expect((await world.conversations())[0]?.pendingApproval).toBeUndefined();
  });
});

describe("two yes from two tabs", () => {
  it("books once", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    const other = await world.visitor(world.demo, visitor.token);
    await visitor.say("m1", "I want to book a visit at 9");
    await world.run();
    await Promise.all([visitor.say("a1", "Yes"), other.say("b1", "Yes")]);
    await world.run();
    expect(world.booked).toHaveLength(1);
  });
});

describe("a yes with something else right after it", () => {
  it("does what was confirmed, and answers the rest apart", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", "I want to book a visit at 9");
    await world.run();
    await visitor.say("m2", "Yes");
    await visitor.say("m3", "How much is the oven cleaning?");
    await world.run();
    await world.run();
    expect(world.booked).toHaveLength(1);
    expect(last((await visitor.conversation()).messages)?.text).toContain("$38");
  });
});

describe("a job that is cut in the middle of an answer", () => {
  it("does not show twice what was already written", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    const { engine } = world.runtime;
    const run = engine.run.bind(engine);
    let isFirst = true;
    engine.run = (input) => {
      const real = run(input);
      if (!isFirst) return real;
      isFirst = false;
      const cut = async function* () {
        yield { type: "text" as const, delta: "We are" };
        throw new AppError("unavailable", "The database went away");
      };
      return { messages: [], [Symbol.asyncIterator]: cut };
    };
    await visitor.say("m1", "How much is the oven cleaning?");
    await world.run();
    let events: { type: string; data: unknown }[] = [];
    world.model.before = async () => {
      const claims = (await world.conversations())[0];
      events = await world.runtime.storage.forServer(world.tenantId, (_, server) => server.events.after(claims?.customer.channelUserId ?? "", "support", 0, 100));
    };
    await world.run(60_000);
    expect(events.map(({ type }) => type)).toEqual(["message", "restart"]);
    expect((await visitor.conversation()).messages.map(({ author }) => author)).toEqual(["customer", "agent"]);
  });
});

describe("an answer that cannot be given", () => {
  it("does not leave the customer without a word when the model is down", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    world.model.before = async () => {
      throw new AppError("unavailable", "The provider is down");
    };
    await visitor.say("m1", "How much is the oven cleaning?");
    await world.run();
    expect(last((await visitor.conversation()).messages)).toMatchObject({ author: "agent" });
  });

  it("nor when our own part fails for good: a person is called", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    const { engine } = world.runtime;
    engine.run = () => {
      throw new AppError("internal", "Something of ours is broken");
    };
    await visitor.say("m1", "How much is the oven cleaning?");
    for (let attempt = 0; attempt < 6; attempt++) await world.run(60 * 60_000);
    const { status, messages } = await visitor.conversation();
    expect(status).toBe("waiting_human");
    expect(last(messages)).toMatchObject({ author: "agent" });
  });
});

describe("a message with nothing inside", () => {
  it("is refused before opening a conversation", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    expect((await visitor.say("m1", "  \n ")).status).toBe(400);
    expect(await world.conversations()).toEqual([]);
  });
});

describe("reloading the page", () => {
  it("still shows the buttons of what waits for an answer", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", "Quiero reservar una visita a las 9");
    await world.run();
    expect(last((await visitor.conversation()).messages)).toMatchObject({ options: ["Sí", "No"] });
  });

  it("shows nothing of a conversation that was closed", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    const staff = await world.staff();
    await visitor.say("m1", "How much is the oven cleaning?");
    await world.run();
    const [conversation] = await world.conversations();
    await staff.post(`/v1/conversations/${conversation?.id ?? ""}/close`);
    const { messages, cursor } = (await visitor.conversation()) as unknown as { messages: unknown[]; cursor: number };
    expect(messages).toEqual([]);
    // The stream goes on from here: without it, the events of the old conversation come back.
    expect(cursor).toBeGreaterThan(0);
  });
});

describe("another tenant", () => {
  it("counts its own limits: a flood in one business does not stop the other", async () => {
    const world = await createWorld({ limits: { ipPerMinute: 1000, visitorPerMinute: 1000, tenantPerMinute: 3, loginsPerMinute: 10 } });
    const visitor = await world.visitor();
    const other = await seedDemo(world.assembly, world.worker, [SITE], exampleBusiness([], { tenantId: "north-dental" as TenantId, name: "North Dental" }));
    const neighbour = await world.visitor(other);
    const flood = [];
    for (let index = 0; index < 5; index++) flood.push((await visitor.say(`m${index}`, "Hi")).status);
    expect(flood).toEqual([202, 202, 202, 429, 429]);
    expect((await neighbour.say("m1", "Hi")).status).toBe(202);
  });
});

describe("one person who writes to two numbers of the same business", () => {
  it("goes on with the conversation that was open, and reads the answer where they wrote last", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    const second = new FakeWhatsApp("100000000000009");
    await world.runtime.storage.forTenant(world.tenantId, async ({ agents }) => {
      const support = await agents.get("support");
      if (support !== null) await agents.save({ ...support, id: "front" });
    });
    const { phoneNumberId, appSecret, verifyToken, accessToken } = second;
    const { path } = await connectChannel(world.runtime, { channel: "whatsapp", tenantId: world.tenantId, agentId: "front", phoneNumberId, appSecret, verifyToken, accessToken });
    const [from, at] = ["15125550142", new Date(START)];
    await whatsapp(world.whatsapp.webhook([{ id: "wamid.1", from, at, text: "How much is the oven cleaning?" }]));
    await world.run();
    const { headers, body } = second.webhook([{ id: "wamid.2", from, at, text: "And the fridge?" }]);
    expect((await world.request(path, { method: "POST", headers: headers, body: Buffer.from(body) })).status).toBe(200);
    await world.run();
    expect(await world.conversations()).toMatchObject([{ agentId: "support" }]);
    expect(world.whatsapp.sent).toHaveLength(2);
    expect(world.whatsapp.urls.map((url) => url.split("/").at(-2))).toEqual(["100000000000001", "100000000000009"]);
  });
});

describe("the button of an older question", () => {
  it("does not accept the newer one", async () => {
    const world = await createWorld();
    const { telegram } = await world.providers();
    let update = 1;
    const say = async (text: string): Promise<void> => {
      await telegram(world.telegram.update(update++, 42, world.clock.now(), { text }));
      await world.run();
    };
    await say("I want to book a visit at 9");
    const askedAt = world.clock.now();
    await world.run(60_000);
    await say("How much is the oven cleaning?");
    await say("I want to book a visit at 11");
    expect(world.telegram.sent.at(-1)?.buttons).toEqual(["Yes", "No"]);
    await telegram(world.telegram.press(update++, 42, "Yes", askedAt));
    await world.run();
    expect(world.booked).toEqual([]);
  });

  it("and the button of the question that waits does", async () => {
    const world = await createWorld();
    const { telegram } = await world.providers();
    await telegram(world.telegram.update(1, 42, world.clock.now(), { text: "I want to book a visit at 9" }));
    await world.run();
    await telegram(world.telegram.press(2, 42, "Yes", world.clock.now()));
    await world.run();
    expect(world.booked).toHaveLength(1);
  });
});

describe("a process that ends in the middle of the last attempt", () => {
  it("does not leave the customer without an answer", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", "How much is the oven cleaning?");
    world.clock.advance(1500);
    const { storage } = world.runtime;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const now = world.clock.now();
      const lease = new Date(now.getTime() + 60_000).toISOString();
      await storage.forWorker(async (sql) => {
        await sql.query("select * from recover_lost_jobs($1::timestamptz)", [now.toISOString()]);
        await sql.query("select * from claim_job($1::text[], $2::timestamptz, $3::timestamptz)", [["answer"], now.toISOString(), lease]);
      });
      world.clock.advance(61_000);
    }
    await world.run();
    const { status, messages } = await visitor.conversation();
    expect(status).toBe("waiting_human");
    expect(last(messages)).toMatchObject({ author: "agent" });
  });
});

describe("an agent that changes", () => {
  const change = async (world: Awaited<ReturnType<typeof createWorld>>): Promise<void> =>
    world.runtime.storage.forTenant(world.tenantId, async (store) => {
      const current = await store.agents.get("support");
      if (current === null) throw new Error("There is no agent");
      const { version: _version, tenantId: _tenantId, ...rest } = current;
      await store.agents.save({ ...rest, greeting: { en: "Hi, I am the AI assistant of Bright Home.", es: "Hola, soy el asistente de IA de Bright Home." } });
    });

  it("is the new one for whoever writes again the next day, and the same in the middle of a talk", async () => {
    const world = await createWorld();
    const { telegram } = await world.providers();
    let update = 1;
    const say = async (): Promise<number | undefined> => {
      await telegram(world.telegram.update(update++, 42, world.clock.now(), { text: "How much is the oven cleaning?" }));
      await world.run();
      return (await world.conversations())[0]?.agentVersion;
    };
    const first = await say();
    await change(world);
    expect(await say()).toBe(first);
    world.clock.advance(24 * 60 * 60_000);
    expect(await say()).toBe((first ?? 0) + 1);
  });
});

describe("two numbers of the same business", () => {
  it("both work: the second does not take the place of the first", async () => {
    const world = await createWorld();
    const keys = { tenantId: world.tenantId, agentId: "support", appSecret: "another-app-secret", verifyToken: "another-verify-token", accessToken: "another-access-token" };
    const { paths } = await world.providers();
    const second = await connectChannel(world.runtime, { channel: "whatsapp", ...keys, phoneNumberId: "200000000000002" });
    expect(second.path).not.toBe(paths.whatsapp);
    expect(await connectChannel(world.runtime, { channel: "whatsapp", ...keys, phoneNumberId: "200000000000002" })).toEqual(second);
    const list = await world.runtime.storage.forServer(world.tenantId, (_, server) => server.connections.list());
    expect(list.filter(({ channel }) => channel === "whatsapp").map(({ config }) => config.phoneNumberId)).toEqual([world.whatsapp.phoneNumberId, "200000000000002"]);
  });
});

describe("an answer that starts again", () => {
  it("counts what the first one cost", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", "How much is the oven cleaning?");
    let isFirst = true;
    world.model.before = async () => {
      if (!isFirst) return;
      isFirst = false;
      await visitor.say("m2", "And the fridge?");
    };
    await world.run();
    await world.run();
    const { rows: runs } = await world.db.transaction((sql) => sql.query<{ total: number }>("select coalesce(sum(cost_usd), 0)::float8 as total from costs where kind = 'model'"));
    const { rows: steps } = await world.db.transaction((sql) => sql.query<{ total: number }>("select coalesce(sum(cost_usd), 0)::float8 as total from trace_steps"));
    expect(runs[0]?.total).toBeCloseTo(steps[0]?.total ?? -1, 6);
  });
});
