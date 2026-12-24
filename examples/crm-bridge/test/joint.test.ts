import { createHash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { guardedFetch, WebhookCrm, sendWebhook } from "@ai-agents/connectors";
import { crmContract } from "@ai-agents/connectors/testing";
import type { TenantId } from "@ai-agents/contracts";
import { Alerts, createLogger, ManualClock, MockAlertChannel, sequentialIds } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { assemble, brightHome, createApp, seedDemo } from "@ai-agents/server";
import { openPglite, migrate } from "@ai-agents/storage";
import { createSupportTools } from "@ai-agents/support";
import { brightHomeOrders, TIME_ZONE } from "@ai-agents/support/bright-home";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createBridge, type Bridge } from "../bridge.ts";

vi.setConfig({ testTimeout: 30_000 });

const NOW = "2026-07-20T15:00:00.000Z";
const SECRET = "an-invented-secret-for-the-test";
const URL_OF_BRIDGE = "https://crm.bright-home.test/leads";
const tenant = "bright-home" as TenantId;

async function connected() {
  const clock = new ManualClock(NOW);
  const bridge = createBridge({ secret: SECRET, clock });
  /** The bridge is reached through the same guard as any webhook, with its name resolving to a public address. */
  const fetch = guardedFetch({ resolve: async () => [{ address: "93.184.216.34", family: 4 }], transport: (url, init) => bridge.handle(new Request(url, init)) });
  const crm = new WebhookCrm({ target: () => ({ url: URL_OF_BRIDGE, notesUrl: URL_OF_BRIDGE, secret: SECRET }), clock, fetch });
  return { clock, bridge, crm, fetch };
}

/** A visitor of the website of Bright Home, whose assistant sends its leads to that CRM. */
async function website(crm: WebhookCrm, clock: ManualClock) {
  const db = await openPglite();
  onTestFinished(() => db.close());
  await migrate(db);
  const business = { ...brightHome, tools: ({ countAttempt }: Parameters<typeof brightHome.tools>[0]) => createSupportTools({ orders: brightHomeOrders(clock), crm, countAttempt, timeZone: TIME_ZONE }) };
  const assembly = assemble({
    db,
    model: business.model(),
    expectedModel: "mock-1",
    prices: business.prices,
    embeddings: new MockEmbeddings(),
    tunings: business.tunings,
    tools: business.tools,
    clock,
    ids: sequentialIds(),
    logger: createLogger({ level: "error", sink: () => undefined }),
    alerts: new Alerts({ channels: [new MockAlertChannel()], clock }),
    serverSecret: "an-invented-secret-only-for-this-test",
  });
  const worker = assembly.createWorker();
  const app = createApp(assembly.runtime);
  const { widgetKey } = await seedDemo(assembly, worker, ["https://bright-home.test"], business);
  const post = (path: string, body: unknown, headers: Record<string, string>) => app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const session = (await (await post("/v1/widget/session", { key: widgetKey }, { origin: "https://bright-home.test" })).json()) as { token: string };
  const visitor = { authorization: `Bearer ${session.token}`, origin: "https://bright-home.test" };
  return async (id: string, text: string): Promise<void> => {
    await post("/v1/widget/messages", { id, text }, visitor);
    clock.advance(assembly.runtime.settings.debounceMs);
    await worker.runDue();
    await worker.runDue();
  };
}

const leadsOf = async ({ crm }: Bridge) => crm.listLeads();

describe("a chat of this repository and the lead-capture of AI-automation", () => {
  it("ends in one lead with a score, an owner and a note, however often the yes arrives", async () => {
    const { clock, bridge, crm } = await connected();
    const say = await website(crm, clock);
    await say("m1", "I want a quote for a deep cleaning today, as soon as possible");
    await say("m2", "I'm Laura Gómez, 512-555-0142, laura@example.test");
    expect(await leadsOf(bridge)).toEqual([]);
    await say("m3", "yes");
    await say("m3", "yes");
    await say("m4", "yes");

    const [lead, ...others] = await leadsOf(bridge);
    expect(others).toEqual([]);
    expect(lead?.score).toMatch(/^(hot|warm|cold)$/);
    expect(lead?.ownerId).toBeDefined();
    expect(bridge.captured).toMatchObject([{ status: "created", score: { label: lead?.score } }]);
    expect(await bridge.crm.listContacts()).toMatchObject([{ firstName: "Laura", lastName: "Gómez", email: "laura@example.test", phone: "+15125550142" }]);
    const [note] = await bridge.crm.listNotes({ type: "lead", id: lead?.id ?? "" });
    expect(note?.body).toContain("deep cleaning");
  });
});

describe("the bridge", () => {
  const lead = { message: "A quote, please", email: "ramona@example.test", source: "web", conversationId: "c1" };

  it("takes the same delivery twice and writes it once", async () => {
    const { bridge, crm } = await connected();
    const first = await crm.createLead(tenant, lead, "k1");
    expect(await crm.createLead(tenant, lead, "k1")).toEqual(first);
    expect(bridge.captured.map(({ status }) => status)).toEqual(["created", "repeated"]);
    expect(await leadsOf(bridge)).toHaveLength(1);
  });

  it("writes a note once", async () => {
    const { bridge, crm } = await connected();
    const { externalId } = await crm.createLead(tenant, lead, "k1");
    await crm.addNote(tenant, { leadId: externalId, body: "Call after five" }, "n1");
    await crm.addNote(tenant, { leadId: externalId, body: "Call after five" }, "n1");
    const notes = await bridge.crm.listNotes({ type: "lead", id: externalId });
    expect(notes.filter(({ body }) => body === "Call after five")).toHaveLength(1);
  });

  it("refuses a delivery signed with another secret, and one that is old", async () => {
    const { bridge, clock, fetch } = await connected();
    const send = (secret: string, at: ManualClock) => sendWebhook({ url: URL_OF_BRIDGE, secret }, { email: "eve@example.test" }, "x", { clock: at, fetch });
    await expect(send("another-secret", clock)).rejects.toMatchObject({ code: "unauthorized" });
    await expect(send(SECRET, new ManualClock("2026-07-20T14:00:00Z"))).rejects.toMatchObject({ code: "unauthorized" });
    expect(await leadsOf(bridge)).toEqual([]);
  });

  it("says that a lead with no way to answer is not taken", async () => {
    const { crm } = await connected();
    await expect(crm.createLead(tenant, { message: "Hello", source: "web", conversationId: "c1" }, "k")).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("the CRM reached by webhook", () => {
  it.each(crmContract)("$name", async ({ check }) => {
    const { bridge, crm } = await connected();
    await check({ crm, tenantId: tenant, leads: async () => (await leadsOf(bridge)).length, notes: async (leadId) => (await bridge.crm.listNotes({ type: "lead", id: leadId })).map(({ body }) => body) });
  });
});

describe("the copy of AI-automation", () => {
  it("is the one of its commit, byte for byte", () => {
    const root = fileURLToPath(new URL("../vendor/ai-automation/", import.meta.url));
    const manifest = JSON.parse(readFileSync(`${root}MANIFEST.json`, "utf8")) as { commit: string; files: Record<string, string> };
    expect(manifest.commit).toMatch(/^[0-9a-f]{40}$/);
    const present = globSync("**/*.ts", { cwd: root }).map((path) => path.replaceAll("\\", "/")).filter((path) => path !== "src/core/index.ts");
    expect(present.sort()).toEqual(Object.keys(manifest.files));
    const changed = Object.entries(manifest.files).filter(([path, hash]) => createHash("sha256").update(readFileSync(`${root}${path}`)).digest("hex") !== hash);
    expect(changed).toEqual([]);
  });
});
