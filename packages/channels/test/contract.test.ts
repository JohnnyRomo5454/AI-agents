import type { OutboundMessage, TenantId } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { describe, it } from "vitest";
import { signVisitorToken, TelegramChannel, WebChannel, WhatsAppChannel } from "../src/index.ts";
import { channelContract, FakeTelegram, FakeWhatsApp, webRequest, type ChannelFixture } from "../src/testing/index.ts";

const clock = new ManualClock("2026-01-05T10:00:00Z");

function web(): ChannelFixture {
  const sent: OutboundMessage[] = [];
  const secret = "a-secret-of-the-server-for-tests";
  const claims = { tenantId: "bright-home" as TenantId, agentId: "support", visitorId: "visitor_1", origin: "https://bright-home.test", expiresAt: 4_000_000_000 };
  return {
    channel: new WebChannel({ secret, clock, publish: async (message) => void sent.push(message) }),
    requests: (messages) => [webRequest(signVisitorToken(claims, secret), { messages })],
    forged: () => webRequest(signVisitorToken(claims, "another-secret"), { id: "m1", text: "Hi" }),
    receipt: () => webRequest(signVisitorToken(claims, secret), { messages: [] }),
    recipient: "visitor_1",
    delivered: () => sent.map(({ text, options = [] }) => ({ text, buttons: options })),
  };
}

function whatsapp(): ChannelFixture {
  const fake = new FakeWhatsApp();
  const { appSecret, verifyToken, accessToken, phoneNumberId } = fake;
  const message = (id: string, text: string) => ({ id: `wamid.${id}`, from: "15125550142", at: clock.now(), text });
  return {
    channel: new WhatsAppChannel({ appSecret, verifyToken, accessToken, phoneNumberId, clock, fetch: fake.fetch }),
    requests: (messages) => [fake.webhook(messages.map(({ id, text }) => message(id, text)))],
    forged: () => ({ ...fake.webhook([message("x", "Hi")]), headers: { "x-hub-signature-256": `sha256=${"0".repeat(64)}` } }),
    receipt: () => fake.receipt(),
    recipient: "15125550142",
    delivered: () => fake.sent,
  };
}

function telegram(): ChannelFixture {
  const fake = new FakeTelegram();
  const channel = new TelegramChannel({ botToken: fake.botToken, secretToken: fake.secretToken, clock, fetch: fake.fetch, wait: async () => undefined });
  const ids = new Map<string, number>();
  const idOf = (id: string): number => ids.get(id) ?? ids.set(id, ids.size + 1).get(id) ?? 0;
  return {
    channel,
    // Telegram sends one update in each request.
    requests: (messages) => messages.map(({ id, text }) => fake.update(idOf(id), 5_550_142, clock.now(), { text })),
    forged: () => ({ ...fake.update(1, 5_550_142, clock.now(), { text: "Hi" }), headers: { "x-telegram-bot-api-secret-token": "another" } }),
    receipt: () => fake.signed({ update_id: 900, edited_message: { text: "changed" } }),
    recipient: "5550142",
    delivered: () => fake.sent,
  };
}

describe.each([
  ["web", web],
  ["whatsapp", whatsapp],
  ["telegram", telegram],
])("channel contract: %s", (_, fixture) => {
  for (const { name, run } of channelContract) it(name, () => run(fixture()));
});
