/** A whole server on PGlite, with a clock that the test moves and fake providers. */
import type { ModelEvent, ModelProvider, ModelRequest, TenantId } from "@ai-agents/contracts";
import { AsyncResource } from "node:async_hooks";
import { FakeTelegram, FakeWhatsApp } from "@ai-agents/channels/testing";
import { Alerts, createLogger, ManualClock, MockAlertChannel, sequentialIds } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { openTestDatabase } from "@ai-agents/storage/testing";
import { onTestFinished, vi } from "vitest";
import {
  assemble,
  connectChannel,
  createApp,
  demoModel,
  demoPrices,
  demoTools,
  demoTunings,
  seedDemo,
  type Booking,
  type Demo,
  type Settings,
} from "../src/index.ts";

// Each test opens its own database and applies every migration: more than the usual 5 seconds on a slow machine.
vi.setConfig({ testTimeout: 30_000 });

export const START = "2026-07-20T15:00:00.000Z";
export const SITE = "https://bright-home.test";

/** The model of the demo, where a test can stop an answer in the middle or change what happens meanwhile. */
export class HookedModel implements ModelProvider {
  readonly name = "mock";
  requests: ModelRequest[] = [];
  inner: ModelProvider = demoModel();
  /** Runs before each answer. */
  before: ((request: ModelRequest) => Promise<void>) | undefined;
  /** Runs after each piece of an answer. */
  after: ((event: ModelEvent, request: ModelRequest) => Promise<void>) | undefined;

  stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    this.requests.push(structuredClone(request));
    const answer = async function* (model: HookedModel): AsyncGenerator<ModelEvent> {
      await model.before?.(request);
      for await (const event of model.inner.stream(request, signal)) {
        yield event;
        await model.after?.(event, request);
      }
    };
    return answer(this);
  }
}

export interface Visitor {
  token: string;
  say: (id: string, text: string) => Promise<Response>;
  conversation: () => Promise<{ status: string | null; messages: { id: string; author: string; text: string }[] }>;
}

export async function createWorld(settings: Partial<Settings> = {}) {
  const lines: string[] = [];
  const logger = createLogger({ level: "debug", sink: (line) => lines.push(line) });
  const database = await openTestDatabase(process.env.DATABASE_URL, logger);
  const clock = new ManualClock(START);
  const alerts = new MockAlertChannel();
  const whatsapp = new FakeWhatsApp();
  const telegram = new FakeTelegram();
  const model = new HookedModel();
  const booked: Booking[] = [];
  let tokens = 0;

  const assembly = assemble({
    db: database.db,
    model,
    expectedModel: "mock-1",
    prices: demoPrices,
    embeddings: new MockEmbeddings(),
    tunings: demoTunings,
    tools: demoTools(booked),
    clock,
    ids: sequentialIds(),
    logger,
    alerts: new Alerts({ channels: [alerts], clock }),
    serverSecret: "a-test-secret-of-the-server-that-signs",
    token: () => `token${String(++tokens).padStart(4, "0")}`,
    settings: { streamPollMs: 5, ...settings },
    fetch: { whatsapp: whatsapp.fetch, telegram: telegram.fetch },
    wait: async () => undefined,
    engineOptions: { retryDelayMs: 0 },
  });
  const { runtime } = assembly;
  const worker = assembly.createWorker({ random: () => 1 });
  const closing = new AbortController();
  const app = createApp(runtime, { closing: closing.signal });
  onTestFinished(async () => {
    closing.abort();
    await database.close();
  });
  const demo = await seedDemo(assembly, worker, [SITE]);
  // A test sends requests from inside a job, and a real request never carries the tenant of whoever caused it.
  const request = AsyncResource.bind(async (path: string, init?: RequestInit) => app.request(path, init));

  const json = (body: unknown, headers: Record<string, string> = {}) => ({ method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  /** Lets the quiet time pass, and does everything that is due. */
  const run = async (ms: number = runtime.settings.debounceMs): Promise<void> => {
    clock.advance(ms);
    await worker.runDue();
  };

  async function visitor(of: Demo = demo, token?: string): Promise<Visitor> {
    const response = await request("/v1/widget/session", json({ key: of.widgetKey, ...(token === undefined ? {} : { token }) }, { origin: SITE }));
    const session = (await response.json()) as { token: string };
    const headers = { authorization: `Bearer ${session.token}`, origin: SITE };
    return {
      token: session.token,
      say: async (id, text) => request("/v1/widget/messages", json({ id, text }, headers)),
      conversation: async () => (await request("/v1/widget/conversation", { headers })).json() as ReturnType<Visitor["conversation"]>,
    };
  }

  /** The person of the panel: their cookie and the token against forged requests. */
  async function staff(of: Demo = demo) {
    const { business, email, password } = of.owner;
    const response = await request("/v1/panel/login", json({ business, email, password }));
    const { csrfToken } = (await response.json()) as { csrfToken: string };
    const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    const headers = { cookie, "x-csrf-token": csrfToken };
    return {
      headers,
      get: async (path: string) => request(path, { headers: { cookie } }),
      post: async (path: string, body: unknown = {}, more: Record<string, string> = {}) => request(path, json(body, { ...headers, ...more })),
    };
  }

  const tenantId = demo.owner.business as TenantId;
  /** Connects the fake WhatsApp number and Telegram bot, and delivers as each of them does. */
  async function providers() {
    const number = await connectChannel(runtime, {
      channel: "whatsapp",
      tenantId,
      agentId: "support",
      phoneNumberId: whatsapp.phoneNumberId,
      appSecret: whatsapp.appSecret,
      verifyToken: whatsapp.verifyToken,
      accessToken: whatsapp.accessToken,
    });
    const bot = await connectChannel(runtime, { channel: "telegram", tenantId, agentId: "support", botToken: telegram.botToken, secretToken: telegram.secretToken });
    const deliver = (path: string) => async (delivery: { headers: Record<string, string | undefined>; body: Uint8Array }) =>
      request(path, { method: "POST", headers: delivery.headers as Record<string, string>, body: Buffer.from(delivery.body) });
    return { paths: { whatsapp: number.path, telegram: bot.path }, whatsapp: deliver(number.path), telegram: deliver(bot.path) };
  }

  const conversations = () => runtime.storage.forTenant(tenantId, async (store) => (await store.conversations.list({}, {})).items);
  const messagesOf = (conversationId: string) => runtime.storage.forServer(tenantId, (_, server) => server.inbox.messages(conversationId, 100));

  return { app, request, runtime, assembly, worker, clock, alerts, whatsapp, telegram, model, booked, demo, tenantId, lines, run, visitor, staff, providers, conversations, messagesOf, json };
}

export type World = Awaited<ReturnType<typeof createWorld>>;
