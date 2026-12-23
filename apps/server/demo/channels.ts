/** One person asks the same business by the website, by WhatsApp and by Telegram. No keys, no network, same output every time. */
import { FakeTelegram, FakeWhatsApp } from "@ai-agents/channels/testing";
import { Alerts, createLogger, ManualClock, MockAlertChannel, sequentialIds } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { migrate, openPglite } from "@ai-agents/storage";
import { assemble, connectChannel, createApp, seedDemo } from "../src/index.ts";
import { exampleBusiness, type Booking } from "./example.ts";

const SITE = "https://bright-home.test";
const PHONE = "15125550142";
const CHAT = 4210;

const print = (line = ""): void => console.log(line);
const clock = new ManualClock("2026-07-20T15:00:00Z");
const whatsapp = new FakeWhatsApp();
const telegram = new FakeTelegram();
const alerts = new MockAlertChannel();
const booked: Booking[] = [];
const business = exampleBusiness(booked);
let tokens = 0;

const db = await openPglite();
await migrate(db);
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
  alerts: new Alerts({ channels: [alerts], clock }),
  serverSecret: "an-invented-secret-only-for-this-demo",
  token: () => `demo${++tokens}`,
  fetch: { whatsapp: whatsapp.fetch, telegram: telegram.fetch },
  wait: async () => undefined,
});
const worker = assembly.createWorker();
const app = createApp(assembly.runtime);
const { widgetKey, owner } = await seedDemo(assembly, worker, [SITE], business);

const place = { tenantId: owner.business, agentId: "support" };
const number = await connectChannel(assembly.runtime, { channel: "whatsapp", ...place, phoneNumberId: whatsapp.phoneNumberId, appSecret: whatsapp.appSecret, verifyToken: whatsapp.verifyToken, accessToken: whatsapp.accessToken });
const bot = await connectChannel(assembly.runtime, { channel: "telegram", ...place, botToken: telegram.botToken, secretToken: telegram.secretToken });

const post = (path: string, body: unknown, headers: Record<string, string> = {}) => app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const fromProvider = (path: string, request: { headers: Record<string, string | undefined>; body: Uint8Array }) =>
  app.request(path, { method: "POST", headers: request.headers as Record<string, string>, body: Buffer.from(request.body) });
/** The quiet time passes and the worker does what is due. */
const answer = async (): Promise<void> => {
  clock.advance(assembly.runtime.settings.debounceMs);
  await worker.runDue();
};

print("\n1. The website: the widget opens a session and reads the answer");
const { token } = (await (await post("/v1/widget/session", { key: widgetKey }, { origin: SITE })).json()) as { token: string };
const visitor = { authorization: `Bearer ${token}`, origin: SITE };
let shown = 0;
async function web(id: string, text: string): Promise<void> {
  await post("/v1/widget/messages", { id, text }, visitor);
  await answer();
  const { messages } = (await (await app.request("/v1/widget/conversation", { headers: visitor })).json()) as { messages: { author: string; text: string }[] };
  for (const message of messages.slice(shown)) print(`   ${message.author.padEnd(8)} ${message.text}`);
  shown = messages.length;
}
await web("m1", "How much is the oven cleaning?");

print("\n2. WhatsApp: the same webhook arrives three times, and a voice note after it");
let delivered = 0;
function showSent(sent: readonly { text: string; buttons: string[] }[], from: number): number {
  for (const { text, buttons } of sent.slice(from)) print(`   agent    ${text}${buttons.length === 0 ? "" : `  [${buttons.join("] [")}]`}`);
  return sent.length;
}
const question = whatsapp.webhook([{ id: "wamid.1", from: PHONE, at: clock.now(), text: "¿Cuánto cuesta la limpieza de la nevera?" }]);
print("   customer ¿Cuánto cuesta la limpieza de la nevera?   (x3)");
for (let copy = 0; copy < 3; copy++) await fromProvider(number.path, question);
await answer();
delivered = showSent(whatsapp.sent, delivered);
print("   customer (a voice note)");
await fromProvider(number.path, whatsapp.webhook([{ id: "wamid.2", from: PHONE, at: clock.now(), extra: { type: "audio", audio: { id: "1" } } }]));
await answer();
showSent(whatsapp.sent, delivered);

print("\n3. Telegram: a booking is confirmed with a button");
let chat = 0;
print("   customer I want to book a visit at 9");
await fromProvider(bot.path, telegram.update(1, CHAT, clock.now(), { text: "I want to book a visit at 9" }));
await answer();
chat = showSent(telegram.sent, chat);
print("   customer presses Yes");
await fromProvider(bot.path, telegram.press(2, CHAT, "Yes"));
await answer();
showSent(telegram.sent, chat);

print("\n4. A person of the team takes over the website conversation");
await web("m2", "I want to talk to a person");
print(`   alert    ${alerts.sent.at(-1)?.title ?? ""}`);
const login = await post("/v1/panel/login", owner);
const { csrfToken } = (await login.json()) as { csrfToken: string };
const staff = { cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "", "x-csrf-token": csrfToken };
const { items } = (await (await app.request("/v1/conversations?status=waiting_human", { headers: staff })).json()) as { items: { id: string }[] };
const path = `/v1/conversations/${items[0]?.id ?? ""}`;
await post(`${path}/take`, {}, staff);
await web("m3", "Hello? Are you there?");
print("   (the agent stays silent while a person attends)");
await post(`${path}/reply`, { text: "Hi, this is Sam from Bright Home. How can I help?" }, { ...staff, "idempotency-key": "reply-1" });
await answer();
await web("m4", "Never mind, thank you.");

const list = (await (await app.request("/v1/conversations", { headers: staff })).json()) as { items: { channel: string; status: string }[] };
print("\n5. What the panel sees");
for (const { channel, status } of [...list.items].sort((a, b) => a.channel.localeCompare(b.channel))) print(`   ${channel.padEnd(9)} ${status}`);
print(`   Bookings made: ${booked.length}. Messages sent by WhatsApp: ${whatsapp.sent.length}, by Telegram: ${telegram.sent.length}.`);
await db.close();
