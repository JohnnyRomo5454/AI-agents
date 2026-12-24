/** Attacks on the public doors that the other tests do not try. Each one worked before it was written here. */
import { PLATFORM } from "@ai-agents/storage";
import { describe, expect, it, vi } from "vitest";
import { createWorld, SITE, START } from "./world.ts";

const OUTSIDER = { "x-forwarded-for": "198.51.100.66" };
const OWNER = { "x-forwarded-for": "203.0.113.7" };

describe("the login", () => {
  it("does not let somebody lock another address out by writing it as an email", async () => {
    const world = await createWorld({ trustProxy: true, limits: { ipPerMinute: 120, visitorPerMinute: 20, tenantPerMinute: 600, loginsPerMinute: 3 } });
    const { business, email, password } = world.demo.owner;
    for (let turn = 0; turn < 3; turn++) {
      await world.request("/v1/panel/login", world.json({ business: "platform", email: OWNER["x-forwarded-for"], password: "x" }, OUTSIDER));
    }
    const login = await world.request("/v1/panel/login", world.json({ business, email, password }, OWNER));
    expect(login.status).toBe(200);
  });

  it("leaves nothing in the database for businesses that do not exist", async () => {
    const world = await createWorld();
    for (const business of ["ghost-1", "ghost-2", "ghost-3"]) {
      const answer = await world.request("/v1/panel/login", world.json({ business, email: "a@ghost.test", password: "x" }));
      expect(answer.status).toBe(401);
    }
    for (const business of ["ghost-1", "ghost-2", "ghost-3"]) {
      const left = await world.db.transaction(async (sql) => sql.query("select 1 from rate_counters where tenant_id = $1", [business]));
      expect(left.rows).toEqual([]);
    }
  });
});

describe("a widget that the owner removed", () => {
  it("stops working at once, also for whoever already had it open", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    expect((await visitor.say("m1", "Hello")).status).toBe(202);
    const owner = await world.staff();
    const settings = (await (await owner.get("/v1/panel/settings")).json()) as { widgets: { id: string }[] };
    for (const { id } of settings.widgets) await world.request(`/v1/panel/widgets/${id}`, { method: "DELETE", headers: owner.headers });
    expect((await visitor.say("m2", "Still here")).status).toBe(401);
  });
});

describe("live events", () => {
  it("cannot be opened without end by one visitor, and closing one makes room", async () => {
    const world = await createWorld({ streams: { perVisitor: 3, perAddress: 5 } });
    const [ana, luis] = [await world.visitor(), await world.visitor()];
    const listen = (token: string) => world.request("/v1/widget/events", { headers: { authorization: `Bearer ${token}`, origin: SITE } });
    const open = [await listen(ana.token), await listen(ana.token), await listen(ana.token)];
    expect(open.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect((await listen(ana.token)).status).toBe(429);
    // Another visitor is not stopped by her, only by what one address can have open.
    open.push(await listen(luis.token), await listen(luis.token));
    expect((await listen(luis.token)).status).toBe(429);
    await open[0]?.body?.cancel();
    await vi.waitFor(async () => {
      const again = await listen(luis.token);
      expect(again.status).toBe(200);
      open.push(again);
    });
    for (const { body } of open.slice(1)) await body?.cancel();
  });
});

describe("a channel that was disconnected with somebody still waiting", () => {
  it("keeps the answer for a person and tells the team, without calling the model again", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    const owner = await world.staff();
    const disconnect = () => world.request("/v1/panel/channels/whatsapp-support", { method: "DELETE", headers: owner.headers });
    await whatsapp(world.whatsapp.webhook([{ id: "wamid.1", from: "15125550142", at: new Date(START), text: "How much is the oven cleaning?" }]));
    expect((await disconnect()).status).toBe(204);
    await world.run();
    const calls = world.model.requests.length;
    for (let turn = 0; turn < 4; turn++) await world.run(60_000);
    const [conversation] = await world.conversations();
    const detail = (await (await owner.get(`/v1/conversations/${conversation?.id ?? ""}`)).json()) as { unsent: { status: string; reason: string }[] };
    expect(detail.unsent).toMatchObject([{ status: "held", reason: "WhatsApp was disconnected" }]);
    expect(world.alerts.sent.map(({ title }) => title)).toEqual(["A message is waiting for a person to send it"]);
    expect(world.whatsapp.sent).toEqual([]);
    expect(world.model.requests).toHaveLength(calls);
  });
});

describe("the counters of the limits", () => {
  it("are deleted although whoever was counted never comes back", async () => {
    const world = await createWorld();
    for (let n = 0; n < 5; n++) await (await world.visitor()).say("m1", "Hello");
    const count = async () => (await world.db.transaction((sql) => sql.query("select 1 from rate_counters"))).count;
    expect(await count()).toBeGreaterThan(5);
    world.clock.advance(3 * 24 * 60 * 60_000);
    await world.runtime.storage.cleanUp();
    expect(await count()).toBe(0);
  });

  it("have a place of their own that no business can take", async () => {
    const world = await createWorld();
    await expect(world.runtime.storage.saveTenant(PLATFORM, { name: "Me", dailyBudgetUsd: 1, retentionDays: null })).rejects.toMatchObject({ code: "invalid_input" });
  });
});
