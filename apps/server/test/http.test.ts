import { signVisitorToken } from "@ai-agents/channels";
import type { TenantId } from "@ai-agents/contracts";
import { MockModel } from "@ai-agents/models";
import { describe, expect, it } from "vitest";
import { connectChannel, seedDemo } from "../src/index.ts";
import { exampleBusiness } from "../demo/example.ts";
import { hashPassword } from "../src/secrets.ts";
import { createWorld, SITE, type World } from "./world.ts";

const OVEN = "How much is the oven cleaning?";
const OTHER = { tenantId: "north-dental" as TenantId, name: "North Dental" };

const code = async (response: Response | Promise<Response>): Promise<[number, string]> => {
  const answer = await response;
  return [answer.status, ((await answer.json()) as { error: { code: string } }).error.code];
};

interface Event {
  id: number;
  event: string;
  data: { id?: string; author?: string; text?: string; runId?: string; clientId?: string };
}

/** Reads the stream of a visitor until `done` says it has enough, and then cuts the connection. */
async function listen(world: World, token: string, done: (events: Event[]) => boolean, lastId?: number): Promise<Event[]> {
  const response = await world.request(`/v1/widget/events?token=${token}`, { headers: lastId === undefined ? {} : { "last-event-id": String(lastId) } });
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const events: Event[] = [];
  let pending = "";
  while (!done(events)) {
    const { value, done: ended } = await reader.read();
    if (ended) break;
    const blocks = (pending + Buffer.from(value).toString("utf8")).split("\n\n");
    pending = blocks.pop() ?? "";
    for (const block of blocks) {
      const field = (name: string) => new RegExp(`^${name}: (.*)$`, "m").exec(block)?.[1];
      const id = field("id");
      if (id !== undefined) events.push({ id: Number(id), event: field("event") ?? "", data: JSON.parse(field("data") ?? "{}") as Event["data"] });
    }
  }
  await reader.cancel();
  return events;
}

/** What the visitor writes also comes back, for their other tabs. */
const fromUs = (events: Event[]): Event[] => events.filter(({ data }) => data.author !== "customer");
const hasMessage = (events: Event[]): boolean => fromUs(events).some(({ event }) => event === "message");

describe("live events of the web", () => {
  it("gives a visitor who reconnects in the middle of an answer what was missed, and the answer only once", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    let release: () => void = () => undefined;
    const paused = new Promise<void>((resolve) => (release = resolve));
    let written = "";
    world.model.after = async (event) => {
      written += event.type === "text" ? event.delta : "";
      // Held with the first sentence already shown and the rest still to come.
      if (written.includes("Ask") && event.type === "text") await paused;
    };
    world.model.inner = MockModel.script([{ text: "We are open. Ask me anything." }]);

    await visitor.say("m1", "Are you open?");
    const answering = world.run();
    const before = await listen(world, visitor.token, (events) => fromUs(events).length > 0);
    release();
    await answering;
    const after = await listen(world, visitor.token, hasMessage, before.at(-1)?.id);

    expect(before.map(({ event }) => event)).toContain("delta");
    expect(after.filter(({ event }) => event === "message").map(({ data }) => data.text)).toEqual(["We are open. Ask me anything."]);
    expect(after.every(({ id }) => id > (before.at(-1)?.id ?? 0))).toBe(true);
    // Who connects now does not see the pieces again: only the finished answer.
    expect(fromUs(await listen(world, visitor.token, hasMessage)).map(({ event }) => event)).toEqual(["message"]);
  });

  it("shows a visitor only their own conversation", async () => {
    const world = await createWorld();
    const [one, two] = [await world.visitor(), await world.visitor()];
    await one.say("m1", OVEN);
    await two.say("m1", "Can I cancel a visit?");
    await world.run();

    const events = await listen(world, two.token, hasMessage);

    expect(events.map(({ data }) => data.author)).toEqual(["customer", "agent"]);
    expect(events[1]?.data.text).toContain("cancel");
    expect(JSON.stringify(events)).not.toContain("oven");
    expect((await one.conversation()).messages.map(({ text }) => text)[0]).toBe(OVEN);
    expect((await two.conversation()).messages).toHaveLength(2);
  });
});

describe("who can see what", () => {
  it("keeps a visitor of one business away from another", async () => {
    const world = await createWorld();
    const other = await seedDemo(world.assembly, world.worker, [SITE], exampleBusiness([], OTHER));
    const here = await world.visitor();
    const there = await world.visitor(other);
    await here.say("m1", OVEN);
    await world.run();

    expect((await there.conversation()).messages).toEqual([]);
    // The same token saying it is of the other business is not a token: the signature does not match.
    const [payload = "", signature = ""] = here.token.split(".");
    const forged = Buffer.from(Buffer.from(payload, "base64url").toString("utf8").replace("bright-home", "north-dental")).toString("base64url");
    const response = await world.request("/v1/widget/conversation", { headers: { authorization: `Bearer ${forged}.${signature}` } });
    expect(response.status).toBe(401);
  });

  it("keeps the panel and the keys of one business away from the conversations of another", async () => {
    const world = await createWorld();
    const other = await seedDemo(world.assembly, world.worker, [SITE], exampleBusiness([], OTHER));
    const visitor = await world.visitor();
    await visitor.say("m1", OVEN);
    await world.run();
    const [conversation] = await world.conversations();
    const staff = await world.staff(other);

    expect((await (await staff.get("/v1/conversations")).json()) as { items: unknown[] }).toEqual({ items: [] });
    expect(await code(staff.get(`/v1/conversations/${conversation?.id}`))).toEqual([404, "not_found"]);
    expect(await code(staff.post(`/v1/conversations/${conversation?.id}/take`))).toEqual([404, "not_found"]);
  });

  it("does not open the widget on a site that is not in its list, nor with a key that does not exist", async () => {
    const world = await createWorld();
    const open = (key: string, origin: string) => world.request("/v1/widget/session", world.json({ key }, { origin }));

    expect(await code(open(world.demo.widgetKey, "https://elsewhere.test"))).toEqual([403, "forbidden"]);
    expect(await code(open("wk.YnJpZ2h0LWhvbWU.other", SITE))).toEqual([401, "unauthorized"]);
    expect(await code(open("nonsense", SITE))).toEqual([401, "unauthorized"]);
  });

  it("does not accept the token of one site on another, and lets the browser ask first", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    const headers = { authorization: `Bearer ${visitor.token}`, origin: "https://elsewhere.test" };

    expect(await code(world.request("/v1/widget/conversation", { headers }))).toEqual([403, "forbidden"]);
    const preflight = await world.request("/v1/widget/messages", { method: "OPTIONS", headers: { origin: SITE } });
    expect([preflight.status, preflight.headers.get("access-control-allow-origin")]).toEqual([204, SITE]);
  });

  it("goes on with the same conversation when an old token is changed for a new one", async () => {
    const world = await createWorld({ visitorTokenMs: 60_000 });
    const visitor = await world.visitor();
    await visitor.say("m1", OVEN);
    await world.run();
    world.clock.advance(120_000);
    expect(await code(world.request("/v1/widget/conversation", { headers: { authorization: `Bearer ${visitor.token}` } }))).toEqual([401, "unauthorized"]);

    const again = await world.visitor(world.demo, visitor.token);

    expect((await again.conversation()).messages).toHaveLength(2);
  });

  it("does not take over the visitor of a token signed by somebody else", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", OVEN);
    await world.run();
    const [conversation] = await world.conversations();
    const forged = signVisitorToken(
      { tenantId: world.tenantId, agentId: "support", visitorId: conversation?.customer.channelUserId ?? "", origin: SITE, expiresAt: 2_000_000_000 },
      "a secret that is not the one of the server",
    );

    const stranger = await world.visitor(world.demo, forged);

    expect((await stranger.conversation()).messages).toEqual([]);
  });
});

describe("the panel", () => {
  it("says the same to a wrong password and to an unknown person", async () => {
    const world = await createWorld();
    const login = async (email: string, password: string) => {
      const response = await world.request("/v1/panel/login", world.json({ business: "bright-home", email, password }));
      return [response.status, await response.json()];
    };

    expect(await login("owner@bright-home.test", "wrong")).toEqual(await login("nobody@bright-home.test", "demo-password"));
  });

  it("keeps the session in a cookie that scripts cannot read, and ends it on logout", async () => {
    const world = await createWorld();
    const response = await world.request("/v1/panel/login", world.json(world.demo.owner));
    expect(response.headers.get("set-cookie")).toMatch(/^session=.+HttpOnly.+Secure.+SameSite=Strict/);
    const staff = await world.staff();

    expect((await staff.post("/v1/panel/logout")).status).toBe(204);

    expect(await code(staff.get("/v1/panel/me"))).toEqual([401, "unauthorized"]);
  });

  it("ends a session after its time", async () => {
    const world = await createWorld({ sessionMs: 60_000 });
    const staff = await world.staff();
    world.clock.advance(61_000);

    expect(await code(staff.get("/v1/panel/me"))).toEqual([401, "unauthorized"]);
  });

  it("does not log in with what a form of another site can send", async () => {
    const world = await createWorld();
    const form = world.request("/v1/panel/login", { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify(world.demo.owner) });

    expect(await code(form)).toEqual([400, "invalid_input"]);
  });

  it("refuses to write without the token against forged requests", async () => {
    const world = await createWorld();
    const staff = await world.staff();
    const forged = world.request("/v1/conversations/conv_1/take", { method: "POST", headers: { cookie: staff.headers.cookie } });

    expect(await code(forged)).toEqual([403, "forbidden"]);
  });

  it("lets a viewer read and nothing else", async () => {
    const world = await createWorld();
    const passwordHash = await hashPassword("viewer-password");
    await world.runtime.storage.forServer(world.tenantId, (_, server) =>
      server.users.save({ id: "v", email: "viewer@bright-home.test", name: "Viewer", passwordHash, role: "viewer" }),
    );
    const viewer = await world.staff({ ...world.demo, owner: { business: world.tenantId, email: "viewer@bright-home.test", password: "viewer-password" } });

    expect((await viewer.get("/v1/conversations")).status).toBe(200);
    expect(await code(viewer.post("/v1/conversations/conv_1/take"))).toEqual([403, "forbidden"]);
    expect(await code(viewer.get("/v1/panel/api-keys"))).toEqual([403, "forbidden"]);
  });

  it("gives an integration only what its key says, shows the key once, and revokes it", async () => {
    const world = await createWorld();
    const staff = await world.staff();
    const made = (await (await staff.post("/v1/panel/api-keys", { name: "CRM", scopes: ["read"] })).json()) as { id: string; key: string };
    const asKey = (path: string, method = "GET") => world.request(path, { method, headers: { authorization: `Bearer ${made.key}` } });

    expect((await asKey("/v1/conversations")).status).toBe(200);
    expect(await code(asKey("/v1/conversations/conv_1/take", "POST"))).toEqual([403, "forbidden"]);
    expect(await code(asKey("/v1/panel/api-keys"))).toEqual([403, "forbidden"]);
    const listed = JSON.stringify(await (await staff.get("/v1/panel/api-keys")).json());
    expect(listed).toContain("CRM");
    expect(listed).not.toContain(made.key.split(".").at(-1));

    const revoked = await world.request(`/v1/panel/api-keys/${made.id}`, { method: "DELETE", headers: staff.headers });
    expect(revoked.status).toBe(204);
    expect(await code(asKey("/v1/conversations"))).toEqual([401, "unauthorized"]);
  });
});

describe("limits", () => {
  it("stops a visitor who sends too much, and says when to try again", async () => {
    const world = await createWorld({ limits: { ipPerMinute: 100, visitorPerMinute: 2, tenantPerMinute: 100, loginsPerMinute: 10 } });
    const visitor = await world.visitor();
    await visitor.say("m1", "Hi");
    await visitor.say("m2", "Hi");

    const third = await visitor.say("m3", "Hi");

    expect([third.status, third.headers.get("retry-after")]).toEqual([429, "60"]);
    world.clock.advance(61_000);
    expect((await visitor.say("m3", "Hi")).status).toBe(202);
  });

  it("stops guessing passwords", async () => {
    const world = await createWorld({ limits: { ipPerMinute: 100, visitorPerMinute: 20, tenantPerMinute: 100, loginsPerMinute: 3 } });
    const guess = () => world.request("/v1/panel/login", world.json({ business: "bright-home", email: "owner@bright-home.test", password: "guess" }));
    const statuses: number[] = [];
    for (let n = 0; n < 5; n++) statuses.push((await guess()).status);

    expect(statuses).toEqual([401, 401, 401, 429, 429]);
  });

  it("drops the flood of one phone and still answers the others of the same delivery", async () => {
    const world = await createWorld({ limits: { ipPerMinute: 100, visitorPerMinute: 1, tenantPerMinute: 100, loginsPerMinute: 10 } });
    const { whatsapp } = await world.providers();
    const at = world.clock.now();

    const response = await whatsapp(
      world.whatsapp.webhook([
        { id: "wamid.1", from: "15125550142", at, text: OVEN },
        { id: "wamid.2", from: "15125550142", at, text: OVEN },
        { id: "wamid.3", from: "15125550177", at, text: OVEN },
      ]),
    );
    await world.run();

    expect(response.status).toBe(200);
    expect(world.whatsapp.sent.map(({ to }) => to).sort()).toEqual(["15125550142", "15125550177"]);
  });

  it("refuses a body that is too large", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();

    expect((await visitor.say("m1", "a".repeat(70_000))).status).toBe(413);
  });
});

describe("webhooks", () => {
  it("answers the verification of WhatsApp only with the right word", async () => {
    const world = await createWorld();
    const { paths } = await world.providers();
    const verify = (token: string) => world.request(`${paths.whatsapp}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=1234`);

    expect(await (await verify(world.whatsapp.verifyToken)).text()).toBe("1234");
    expect((await verify("wrong")).status).toBeGreaterThanOrEqual(400);
  });

  it("refuses what is not signed by the provider of that business", async () => {
    const world = await createWorld();
    const { paths } = await world.providers();
    const delivery = world.whatsapp.webhook([{ id: "wamid.1", from: "15125550142", at: world.clock.now(), text: OVEN }]);
    const post = (path: string, headers: Record<string, string>) => world.request(path, { method: "POST", headers, body: Buffer.from(delivery.body) });

    expect((await post(paths.whatsapp, { "x-hub-signature-256": "sha256=0000" })).status).toBe(401);
    expect((await post("/v1/webhooks/whatsapp/bm9ib2R5.whatsapp-support", delivery.headers)).status).toBe(401);
    expect((await post(paths.telegram, { "x-telegram-bot-api-secret-token": "wrong" })).status).toBe(401);
    // A connection of one kind is not a door of the other.
    expect((await post(paths.telegram.replace("/telegram/", "/whatsapp/"), delivery.headers)).status).toBe(401);
    expect(await world.conversations()).toEqual([]);
  });

  it("does not save the keys of the channels as they are", async () => {
    const world = await createWorld();
    await world.providers();

    const saved = await world.runtime.storage.forServer(world.tenantId, (_, server) => server.connections.get("whatsapp-support"));

    expect(saved?.secrets).toBeDefined();
    expect(saved?.secrets).not.toContain(world.whatsapp.accessToken);
  });

  it("does not connect a channel to an agent that does not exist, or with keys that are missing", async () => {
    const world = await createWorld();

    await expect(connectChannel(world.runtime, { channel: "telegram", tenantId: "bright-home", agentId: "nobody", botToken: "123456:invented", secretToken: "invented-secret" })).rejects.toMatchObject({ code: "not_found" });
    await expect(connectChannel(world.runtime, { channel: "telegram", tenantId: "bright-home", agentId: "support" } as never)).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("the server", () => {
  it("says that it is alive and ready", async () => {
    const world = await createWorld();

    expect([await (await world.request("/health")).json(), await (await world.request("/ready")).json()]).toEqual([{ ok: true }, { ready: true }]);
  });

  it("describes its routes with the schemas that check them", async () => {
    const world = await createWorld();
    const api = (await (await world.request("/v1/openapi.json")).json()) as { paths: Record<string, Record<string, { requestBody?: unknown }>> };

    expect(Object.keys(api.paths)).toEqual(expect.arrayContaining(["/v1/widget/messages", "/v1/conversations/{id}/reply", "/v1/webhooks/telegram/{address}"]));
    expect(JSON.stringify(api.paths["/v1/widget/messages"]?.post?.requestBody)).toContain('"required":["id","text"]');
  });

  it("gives the visitor no technical reason", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();

    const response = await visitor.say("an id with spaces", "Hi");

    expect(await response.json()).toEqual({ error: { code: "invalid_input", message: "The message could not be read." } });
  });

  it("never writes a phone number, a password or a key in the logs", async () => {
    const world = await createWorld();
    const { whatsapp } = await world.providers();
    await whatsapp(world.whatsapp.webhook([{ id: "wamid.1", from: "15125550142", at: world.clock.now(), text: "I want to talk to a person" }]));
    await world.run();
    await world.staff();

    const logs = world.lines.join("\n");
    for (const secret of ["15125550142", "demo-password", world.whatsapp.accessToken, world.whatsapp.appSecret]) expect(logs).not.toContain(secret);
  });
});
