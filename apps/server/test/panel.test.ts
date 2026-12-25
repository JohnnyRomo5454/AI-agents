/* The doors of the panel: the numbers, who may change what, two people at once and two businesses. */
import type { ProcessedDocument, TenantId } from "@ai-agents/contracts";
import { samples } from "@ai-agents/document-reader/testing";
import { describe, expect, it } from "vitest";
import { brightHome } from "../src/index.ts";
import { replacePassword } from "../src/passwords.ts";
import { hashPassword } from "../src/secrets.ts";
import { createWorld, type World } from "./world.ts";

const HOUR = 60 * 60_000;
const body = async <T = Record<string, unknown>>(response: Response | Promise<Response>, status = 200): Promise<T> => {
  const done = await response;
  const text = await done.text();
  expect(done.status, text).toBe(status);
  return JSON.parse(text) as T;
};
const code = async (response: Response | Promise<Response>) => {
  const done = await response;
  return [done.status, ((await done.json()) as { error: { message: string } }).error.message];
};

interface Row {
  id: string;
  outcome: string;
  status: string;
  takenByName?: string;
}
interface Totals {
  conversations: number;
  resolvedByAi: number;
  passedToPeople: number;
  stillOpen: number;
  unansweredQuestions: number;
  costUsd: number;
}

async function office(settings = {}) {
  const world = await createWorld(settings, brightHome);
  const owner = await world.staff();
  const rows = async (query = "") => (await body<{ items: Row[] }>(owner.get(`/v1/panel/conversations${query}`))).items;
  const ask = async (id: string, text: string) => {
    const visitor = await world.visitor();
    await visitor.say(id, text);
    await world.run();
    return visitor;
  };
  return { world, owner, rows, ask };
}

/** Another person of the same business, with a session of their own. */
async function colleague(world: World, name: string, role: "agent" | "viewer" | "owner") {
  const email = `${name.toLowerCase()}@bright-home.test`;
  const passwordHash = await hashPassword("a-long-password");
  await world.runtime.storage.forServer(world.tenantId, (_, server) => server.users.save({ id: name, email, name, role, passwordHash }));
  return world.staff({ widgetKey: "", owner: { business: world.tenantId, email, password: "a-long-password" } });
}

describe("the home screen", () => {
  it("shows numbers that are the database, and each one is its list", async () => {
    const setup = await office();
    const { world, ask } = setup;
    let { owner } = setup;
    const rows = async (query = "") => (await body<{ items: Row[] }>(owner.get(`/v1/panel/conversations${query}`))).items;
    await ask("m1", "What time do you open on Saturdays?");
    await ask("m2", "I want to talk to a person");
    await ask("m3", "Do you repair swimming pools?");
    world.clock.advance(25 * HOUR);
    // The session of this morning ended yesterday.
    owner = await world.staff();

    const { totals, days, waiting } = await body<{ totals: Totals; days: { resolvedByAi: number; passedToPeople: number; stillOpen: number; costUsd: number }[]; waiting: { conversations: number } }>(
      owner.get("/v1/panel/overview?days=7"),
    );
    const inDatabase = await world.db.transaction((sql) =>
      sql.query<{ conversations: number; unanswered: number; cost: number }>(
        `select (select count(*)::int from conversations where tenant_id = $1) as conversations,
          (select count(distinct topic)::int from unanswered_questions where tenant_id = $1 and resolved_at is null) as unanswered,
          (select sum(cost_usd)::float8 from costs where tenant_id = $1) as cost`,
        [world.tenantId],
      ),
    );
    expect(totals.conversations).toBe(inDatabase.rows[0]?.conversations);
    expect(totals.unansweredQuestions).toBe(inDatabase.rows[0]?.unanswered);
    expect(totals.costUsd).toBeCloseTo(inDatabase.rows[0]?.cost ?? -1, 6);

    expect(await rows("?days=7")).toHaveLength(totals.conversations);
    expect(await rows("?days=7&outcome=ai")).toHaveLength(totals.resolvedByAi);
    expect(await rows("?days=7&outcome=team")).toHaveLength(totals.passedToPeople);
    expect(await rows("?days=7&outcome=open")).toHaveLength(totals.stillOpen);
    expect(totals).toMatchObject({ conversations: 3, resolvedByAi: 1 });
    expect((await body<{ items: unknown[] }>(owner.get("/v1/panel/unanswered?days=7"))).items).toHaveLength(totals.unansweredQuestions);
    expect(days.reduce((sum, day) => sum + day.resolvedByAi + day.passedToPeople + day.stillOpen, 0)).toBe(3);
    expect(waiting.conversations).toBeGreaterThanOrEqual(1);
    const costs = await body<{ totalUsd: number; lines: { source: string }[] }>(owner.get("/v1/panel/costs?days=7"));
    expect(costs.totalUsd).toBeCloseTo(totals.costUsd, 6);
    expect(new Set(costs.lines.map(({ source }) => source))).toContain("web");
  });

  it("warns once a day when the cap is close", async () => {
    const { world, owner, ask } = await office();
    await body(owner.post("/v1/panel/budget", { dailyBudgetUsd: 0.5, alertShare: 0.01 }));
    await ask("m1", "What time do you open on Saturdays?");
    await ask("m2", "Do you clean windows?");
    await world.run();
    expect(world.alerts.sent.filter(({ title }) => title.includes("budget"))).toHaveLength(1);
  });
});

describe("a person who may only look", () => {
  it("cannot change anything through any door", async () => {
    const { world } = await office();
    const viewer = await colleague(world, "Vera", "viewer");
    const { paths } = await body<{ paths: Record<string, Record<string, { security: Record<string, unknown>[] }>> }>(world.request("/v1/openapi.json"));
    const writes = Object.entries(paths).flatMap(([path, methods]) =>
      Object.entries(methods)
        .filter(([method, { security }]) => method !== "get" && security.some((one) => "session" in one) && path !== "/v1/panel/logout")
        .map(([method]) => [method.toUpperCase(), path.replace(/\{\w+\}/g, "x")] as const),
    );
    expect(writes.length).toBeGreaterThan(20);
    const { loose } = { loose: [] as string[] };
    for (const [method, path] of writes) {
      const response = await world.request(path, { method, headers: { ...viewer.headers, "content-type": "application/json", "idempotency-key": "k" }, body: "{}" });
      // A wrong body is refused before asking who it is, so only these two say it never got in.
      if (response.status !== 403 && response.status !== 400) loose.push(`${method} ${path} ${response.status}`);
    }
    expect(loose).toEqual([]);
  });

  it("is refused for who they are, also with a body that is right", async () => {
    const { world, ask, rows } = await office();
    await ask("m1", "I want to talk to a person");
    const viewer = await colleague(world, "Vera", "viewer");
    const [{ id } = { id: "" }] = await rows();
    for (const [path, sent] of [
      [`/v1/conversations/${id}/take`, {}],
      [`/v1/conversations/${id}/close`, {}],
      ["/v1/panel/budget", { dailyBudgetUsd: 1, alertShare: 0.5 }],
      ["/v1/panel/knowledge/search", { query: "hours" }],
      ["/v1/panel/team", { name: "Eve", email: "eve@bright-home.test", role: "owner" }],
    ] as const) {
      expect((await viewer.post(path, sent)).status, path).toBe(403);
    }
    expect((await viewer.get(`/v1/panel/conversations/${id}`)).status).toBe(200);
    // What the owner changes is not for them to read either.
    expect((await viewer.get("/v1/panel/settings")).status).toBe(403);
  });
});

describe("two people in the same conversation", () => {
  it("never answer it without knowing about each other", async () => {
    const { world, owner, rows, ask } = await office();
    const ana = await colleague(world, "Ana", "agent");
    const ben = await colleague(world, "Ben", "agent");
    await ask("m1", "I want to talk to a person");
    const [{ id } = { id: "" }] = await rows();
    const reply = (who: typeof ana, text: string, key: string) => who.post(`/v1/conversations/${id}/reply`, { text }, { "idempotency-key": key });

    const takes = await Promise.all([ana.post(`/v1/conversations/${id}/take`), ben.post(`/v1/conversations/${id}/take`)]);
    expect(takes.map(({ status }) => status).sort()).toEqual([200, 409]);
    const [first, second] = takes[0]?.status === 200 ? [ana, ben] : [ben, ana];
    const holder = first === ana ? "Ana" : "Ben";

    expect((await reply(first, "Hello, I am here", "k1")).status).toBe(202);
    expect(await code(reply(second, "Me too", "k2"))).toEqual([409, `${holder} is attending this conversation`]);
    expect((await rows())[0]).toMatchObject({ takenByName: holder });

    // Taking it over is a decision, and then the first one is the one who is told.
    expect((await second.post(`/v1/conversations/${id}/take`, { force: true })).status).toBe(200);
    expect((await reply(second, "I take it from here", "k3")).status).toBe(202);
    expect((await reply(first, "Still me", "k4")).status).toBe(409);

    await body(owner.post(`/v1/conversations/${id}/release`));
    expect((await rows())[0]?.takenByName).toBeUndefined();
    expect((await ana.post(`/v1/conversations/${id}/take`)).status).toBe(200);
  });
});

describe("two people in the same document", () => {
  it("do not overwrite each other: the second one has to look again", async () => {
    const world = await createWorld({}, brightHome);
    const reader = world.assembly.createDocumentWorker();
    const owner = await world.staff();
    const ana = await colleague(world, "Ana", "agent");
    const files = (samples().find(({ name }) => name === "invoice-wrong-total")?.files ?? []).map(({ name, content }) => ({ name, content: Buffer.from(content).toString("base64") }));
    const { document } = await body<{ document: ProcessedDocument }>(owner.post("/v1/documents", { files }), 202);
    await reader?.runDue();
    const seen = await body<ProcessedDocument>(owner.get(`/v1/documents/${document.id}`));
    const revision = seen.revision ?? 0;

    const corrected = await body<ProcessedDocument>(ana.post(`/v1/documents/${seen.id}/fields`, { revision, corrections: [{ field: "total", value: "90.00" }] }));
    expect((await owner.post(`/v1/documents/${seen.id}/fields`, { revision, corrections: [{ field: "total", value: "1.00" }] })).status).toBe(409);
    expect((await owner.post(`/v1/documents/${seen.id}/approve`, { revision })).status).toBe(409);
    expect((await body<ProcessedDocument>(owner.get(`/v1/documents/${seen.id}`))).fields.total?.value).toBe(90);
    await body(owner.post(`/v1/documents/${seen.id}/approve`, { revision: corrected.revision }));

    const file = await owner.get(`/v1/documents/${seen.id}/file`);
    expect(file.headers.get("content-type")).toBe("application/pdf");
    expect(file.headers.get("content-security-policy")).toContain("sandbox");
    expect(Buffer.from(await file.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
    expect((await owner.get(`/v1/documents/${seen.id}/file?part=2`)).status).toBe(404);
  });
});

describe("another business", () => {
  it("sees nothing of this one, whatever ids it knows", async () => {
    const { world, rows, ask } = await office();
    await ask("m1", "Do you repair swimming pools?");
    await ask("m2", "I want to talk to a person");
    const [{ id } = { id: "" }] = await rows();

    const other = "harbor" as TenantId;
    await world.runtime.storage.saveTenant(other, { name: "Harbor", dailyBudgetUsd: 1, retentionDays: 30 });
    const passwordHash = await hashPassword("a-long-password");
    await world.runtime.storage.forServer(other, (_, server) => server.users.save({ id: "h", email: "owner@harbor.test", name: "Hal", role: "owner", passwordHash }));
    const hal = await world.staff({ widgetKey: "", owner: { business: other, email: "owner@harbor.test", password: "a-long-password" } });

    expect(await body(hal.get("/v1/panel/me"))).toMatchObject({ business: other, businessName: "Harbor", name: "Hal" });
    expect((await body<{ totals: Totals }>(hal.get("/v1/panel/overview"))).totals).toMatchObject({ conversations: 0, unansweredQuestions: 0, costUsd: 0 });
    for (const path of ["conversations", "approvals", "unanswered", "knowledge", "agents", "calls"]) {
      expect((await body<{ items: unknown[] }>(hal.get(`/v1/panel/${path}`))).items, path).toEqual([]);
    }
    expect((await hal.get(`/v1/panel/conversations/${id}`)).status).toBe(404);
    expect((await hal.get("/v1/panel/agents/support/versions")).status).toBe(404);
    expect((await hal.post(`/v1/conversations/${id}/take`)).status).toBe(404);
  });
});

describe("a question without an answer", () => {
  it("shows up grouped, and once its answer is added the assistant knows it", async () => {
    const { world, owner, ask } = await office();
    await ask("m1", "Do you repair swimming pools?");
    await ask("m2", "Can you repair a swimming pool?");
    const { items } = await body<{ items: { topic: string; times: number; question: string }[] }>(owner.get("/v1/panel/unanswered"));
    expect(items).toHaveLength(1);
    const [group] = items;
    expect(group?.times).toBe(2);

    await body(owner.post("/v1/panel/unanswered/answer", { topic: group?.topic, question: "Do you repair swimming pools?", answer: "No, we do not repair swimming pools.", collection: "public" }), 202);
    await world.run();
    expect((await body<{ items: unknown[] }>(owner.get("/v1/panel/unanswered"))).items).toEqual([]);
    const found = await body<{ answerable: boolean; hits: { quote: string }[] }>(owner.post("/v1/panel/knowledge/search", { query: "Do you repair swimming pools?" }));
    expect(found.answerable).toBe(true);
    expect(found.hits[0]?.quote).toContain("swimming pools");
  });

  it("can be dismissed, and documents can be added and removed", async () => {
    const { world, owner, ask } = await office();
    await ask("m1", "Do you repair swimming pools?");
    const { items } = await body<{ items: { topic: string }[] }>(owner.get("/v1/panel/unanswered"));
    await body(owner.post("/v1/panel/unanswered/dismiss", { topic: items[0]?.topic }));
    expect((await body<{ items: unknown[] }>(owner.get("/v1/panel/unanswered"))).items).toEqual([]);

    const content = Buffer.from("# Pets\n\nWe love pets. Keep your dog in another room while we clean.").toString("base64");
    const added = await body<{ id: string; status: string }>(owner.post("/v1/panel/knowledge", { title: "Pets", collection: "public", type: "markdown", content }), 202);
    expect(added.status).toBe("queued");
    await world.run();
    const listed = await body<{ items: { id: string; status: string }[] }>(owner.get("/v1/panel/knowledge"));
    expect(listed.items.find(({ id }) => id === added.id)?.status).toBe("ready");
    expect((await world.request(`/v1/panel/knowledge/${added.id}`, { method: "DELETE", headers: owner.headers })).status).toBe(204);
    expect((await body<{ items: { id: string }[] }>(owner.get("/v1/panel/knowledge"))).items.map(({ id }) => id)).not.toContain(added.id);
  });
});

describe("an assistant", () => {
  interface Versions {
    items: { version: number; blueprint: Record<string, unknown> & { instructions: string; tools: string[] } }[];
    canEvaluate: boolean;
  }
  const open = async () => {
    const setup = await office();
    const versions = () => body<Versions>(setup.owner.get("/v1/panel/agents/support/versions"));
    const { items } = await versions();
    const { id: _, version: _v, ...draft } = items[0]?.blueprint ?? ({} as Versions["items"][number]["blueprint"]);
    return { ...setup, versions, draft };
  };

  it("is published as a new version, unless somebody else published first, and can go back", async () => {
    const { owner, versions, draft } = await open();
    const changed = { ...draft, instructions: "Always mention the warranty." };
    expect(await body(owner.post("/v1/panel/agents/support/publish", { draft: changed, expectedVersion: 1 }))).toEqual({ version: 2 });
    expect((await owner.post("/v1/panel/agents/support/publish", { draft, expectedVersion: 1 })).status).toBe(409);
    expect((await versions()).items.map(({ version }) => version)).toEqual([2, 1]);
    expect(await body(owner.post("/v1/panel/agents/support/rollback", { version: 1, expectedVersion: 2 }))).toEqual({ version: 3 });
    expect((await versions()).items[0]?.blueprint.instructions).toBe(draft.instructions);
    const mute = { ...draft, greeting: { en: "Hello", es: "Hola" } };
    expect((await owner.post("/v1/panel/agents/support/publish", { draft: mute, expectedVersion: 3 })).status).toBe(400);
    expect((await versions()).items[0]?.version).toBe(3);
  });

  it("can be tried before publishing, and nothing is done or written down", async () => {
    const { world, owner, rows, draft } = await open();
    const tried = await body<{ text: string; tools: { name: string; simulated: boolean }[]; citations: unknown[] }>(
      owner.post("/v1/panel/agents/support/try", { draft, language: "en", messages: [{ role: "customer", text: "What time do you open on Saturdays?" }] }),
    );
    expect(tried.tools).toEqual([{ name: "search_knowledge", ok: true, simulated: false }]);
    expect(tried.citations.length).toBeGreaterThan(0);
    await body(owner.post("/v1/panel/agents/support/try", { draft, language: "en", messages: [{ role: "customer", text: "Do you repair swimming pools?" }] }));
    // What needs the yes of the customer asks for it, and a draft never gets to do it.
    const lead = await body<{ approval: string | null }>(
      owner.post("/v1/panel/agents/support/try", { draft, language: "en", messages: [{ role: "customer", text: "Call me, my name is Laura Gomez, 512-555-0142, I need a quote" }] }),
    );
    expect(lead.approval).toContain("Laura Gomez");
    expect(await rows()).toEqual([]);
    expect((await body<{ items: unknown[] }>(owner.get("/v1/panel/unanswered"))).items).toEqual([]);
    expect((await body<{ totals: Totals }>(owner.get("/v1/panel/overview"))).totals.costUsd).toBeGreaterThan(0);
    expect(world.booked).toEqual([]);
  });

  it("is tested before publishing, and what got worse is named", async () => {
    const { owner, versions, draft } = await open();
    expect((await versions()).canEvaluate).toBe(true);
    interface Evaluation {
      cases: number;
      before: { passed: number };
      after: { passed: number };
      worse: { id: string; problems: string[] }[];
    }
    const same = await body<Evaluation>(owner.post("/v1/panel/agents/support/evaluate", { draft }));
    expect(same.cases).toBeGreaterThan(20);
    expect(same.worse).toEqual([]);
    expect(same.after.passed).toBe(same.before.passed);

    const without = await body<Evaluation>(owner.post("/v1/panel/agents/support/evaluate", { draft: { ...draft, tools: draft.tools.filter((name) => name !== "check_order_or_job") } }));
    expect(without.worse.length).toBeGreaterThan(0);
    expect(without.worse[0]?.problems[0]).toMatch(/^Message \d+: /);
    expect(without.after.passed).toBeLessThan(without.before.passed);
  }, 60_000);
});

describe("the team, the widget and the channels", () => {
  it("keeps an owner, and whoever is removed is out at once", async () => {
    const { world, owner } = await office();
    const { id, password } = await body<{ id: string; password: string }>(owner.post("/v1/panel/team", { name: "Noa", email: "noa@bright-home.test", role: "agent" }), 201);
    const noa = await world.staff({ widgetKey: "", owner: { business: world.tenantId, email: "noa@bright-home.test", password } });
    expect((await noa.get("/v1/panel/conversations")).status).toBe(200);
    expect((await owner.post("/v1/panel/team", { name: "Noa", email: "NOA@bright-home.test", role: "agent" })).status).toBe(409);
    expect((await owner.post("/v1/panel/team/demo-owner/role", { role: "viewer" })).status).toBe(409);
    expect((await world.request(`/v1/panel/team/${id}`, { method: "DELETE", headers: owner.headers })).status).toBe(204);
    expect((await noa.get("/v1/panel/conversations")).status).toBe(401);
  });

  it("lets everybody change their own password, and nobody without knowing it", async () => {
    const { world, owner } = await office();
    const vera = await colleague(world, "Vera", "viewer");
    const account = { business: world.tenantId, email: "vera@bright-home.test" };
    const enter = (password: string) => world.request("/v1/panel/login", world.json({ ...account, password }));
    const { password } = await body<{ password: string }>(owner.post("/v1/panel/team/Vera/password"));
    // The new one from the owner ended the session she had.
    expect((await vera.get("/v1/panel/conversations")).status).toBe(401);

    const [here, elsewhere] = [await world.staff({ widgetKey: "", owner: { ...account, password } }), await world.staff({ widgetKey: "", owner: { ...account, password } })];
    const change = (current: string, next: string) => here.post("/v1/panel/password", { current, next });
    expect((await change("not this one", "a much better one")).status).toBe(403);
    expect((await change(password, "short")).status).toBe(400);
    expect((await elsewhere.get("/v1/panel/conversations")).status).toBe(200);
    expect((await change(password, "a much better one")).status).toBe(200);
    expect((await here.get("/v1/panel/conversations")).status).toBe(200);
    expect((await elsewhere.get("/v1/panel/conversations")).status).toBe(401);
    expect((await enter(password)).status).toBe(401);
    expect((await enter("a much better one")).status).toBe(200);
  });

  it("does not let anybody guess a password from an open session", async () => {
    const { world, owner } = await office();
    const guess = () => owner.post("/v1/panel/password", { current: "wrong", next: "a much better one" });
    const tries = [];
    for (let n = 0; n <= world.runtime.settings.limits.loginsPerMinute; n += 1) tries.push((await guess()).status);
    expect(new Set(tries)).toEqual(new Set([403, 429]));
    expect(tries.at(-1)).toBe(429);
  });

  it("gives a new password only to others of the same team, and never to the accounts of a demo", async () => {
    const { world, owner } = await office();
    expect((await owner.post("/v1/panel/team/demo-owner/password")).status).toBe(409);
    expect((await owner.post("/v1/panel/team/nobody/password")).status).toBe(404);
    const agent = await colleague(world, "Ari", "agent");
    expect((await agent.post("/v1/panel/team/demo-owner/password")).status).toBe(403);
    const { key } = await body<{ key: string }>(owner.post("/v1/panel/api-keys", { name: "CRM", scopes: ["read", "write"] }), 201);
    const withKey = { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ current: "x", next: "a much better one" }) };
    expect((await world.request("/v1/panel/password", withKey)).status).toBe(403);
    world.runtime.demoAccounts.push({ businessName: "Bright Home", role: "owner", ...world.demo.owner });
    expect((await owner.post("/v1/panel/password", { current: world.demo.owner.password, next: "a much better one" })).status).toBe(409);
  });

  it("lets whoever installs it open the door again to an owner who forgot", async () => {
    const { world } = await office();
    const { business, email } = world.demo.owner;
    const password = await replacePassword(world.runtime, world.tenantId, { email });
    expect((await world.request("/v1/panel/login", world.json({ business, email, password }))).status).toBe(200);
    expect((await world.request("/v1/panel/login", world.json(world.demo.owner))).status).toBe(401);
    await expect(replacePassword(world.runtime, world.tenantId, { email: "nobody@example.test" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("shows the widget key and never the keys of a channel", async () => {
    const { world, owner } = await office();
    await body(owner.post("/v1/panel/widgets", { agentId: "support", allowedOrigins: ["https://www.example.test"] }), 201);
    await body(owner.post("/v1/panel/channels", { connection: { channel: "telegram", tenantId: "somebody-else", agentId: "support", botToken: "bot-token-123456", secretToken: "secret-token-123456" } }), 201);
    const settings = await (await owner.get("/v1/panel/settings")).text();
    expect(settings).not.toContain("bot-token-123456");
    expect(settings).not.toContain("secret-token");
    expect(settings).not.toContain("passwordHash");
    const parsed = JSON.parse(settings) as { widgets: { key: string; id: string }[]; channels: { id: string; path: string }[] };
    expect(parsed.widgets.length).toBe(2);
    expect(parsed.channels[0]?.path).toMatch(/^\/v1\/webhooks\/telegram\/.+telegram-support$/);
    expect((await owner.post("/v1/panel/widgets", { agentId: "support", allowedOrigins: ["javascript:alert(1)"] })).status).toBe(400);
    expect((await world.request(`/v1/panel/channels/${parsed.channels[0]?.id}`, { method: "DELETE", headers: owner.headers })).status).toBe(204);
  });
});

describe("a call", () => {
  it("shows what was said and done in order", async () => {
    const { world, owner } = await office();
    const calls = world.runtime.storage.calls;
    const at = (seconds: number) => new Date(world.clock.now().getTime() + seconds * 1000).toISOString();
    await calls.open(world.tenantId, { callId: "call-1", agentId: "support", from: "512-555-0142", to: "512-555-0100", language: "en", startedAt: at(0) });
    await calls.begin(world.tenantId, "call-1", { toolCallId: "t1", tool: "search_knowledge", input: { question: "hours" }, at: at(5), turn: 1 });
    await calls.finish(world.tenantId, "call-1", "t1", { report: { status: "done", tool: "search_knowledge", text: "", messages: [] }, at: at(6) });
    await calls.end(
      world.tenantId,
      "call-1",
      { at: at(20), endedBy: "caller", durationSeconds: 20, transcript: [{ speaker: "caller", text: "Are you open?", atSeconds: 2 }, { speaker: "agent", text: "Yes, we are.", atSeconds: 9 }] },
      "en",
    );
    await calls.saveReport(world.tenantId, "call-1", { result: "answered", reason: "Hours", summary: "Asked for the hours.", done: [], nextSteps: [], warnings: [] });
    expect((await body<{ items: unknown[] }>(owner.get("/v1/panel/calls"))).items).toEqual([
      expect.objectContaining({ callId: "call-1", durationSeconds: 20, result: "answered" }),
    ]);
    const detail = await body<{ timeline: { kind: string; atSeconds: number }[] }>(owner.get("/v1/panel/calls/call-1"));
    expect(detail.timeline.map(({ kind, atSeconds }) => [kind, atSeconds])).toEqual([
      ["said", 2],
      ["action", 5],
      ["said", 9],
    ]);
    expect((await owner.get("/v1/panel/calls/another")).status).toBe(404);
  });
});
