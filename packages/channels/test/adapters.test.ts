import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AppError, type OutboundMessage, type RawRequest, type TenantId } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { readVisitorToken, signVisitorToken, splitText, TelegramChannel, WhatsAppChannel } from "../src/index.ts";
import { FakeTelegram, FakeWhatsApp } from "../src/testing/index.ts";

const clock = new ManualClock("2026-01-05T10:00:00Z");
const fixture = (name: string): RawRequest => ({ headers: {}, body: readFileSync(join(import.meta.dirname, "fixtures", name)), query: {} });
const message = (to: string, text = "Hi", options?: string[]): OutboundMessage => ({
  tenantId: "bright-home" as TenantId,
  to: { channelUserId: to },
  text,
  language: "en",
  idempotencyKey: "k",
  ...(options === undefined ? {} : { options }),
});
const codeOf = async (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "sent",
    (error: unknown) => (error instanceof AppError ? error.code : "other"),
  );

const fakeWhatsApp = new FakeWhatsApp();
const whatsappWith = (fake: FakeWhatsApp) =>
  new WhatsAppChannel({ appSecret: fake.appSecret, verifyToken: fake.verifyToken, accessToken: fake.accessToken, phoneNumberId: fake.phoneNumberId, clock, fetch: fake.fetch });

describe("WhatsApp", () => {
  const channel = whatsappWith(fakeWhatsApp);

  it("reads a text, a pressed button and what it cannot read", () => {
    expect(channel.parse(fixture("whatsapp-text.json"))).toEqual([
      {
        externalId: "wamid.FIXTURE_1",
        customer: { channelUserId: "15125550142", phone: "+15125550142", name: "Laura Ficticia" },
        text: "How much is the oven cleaning?",
        sentAt: "2026-01-05T10:00:00.000Z",
      },
    ]);
    expect(channel.parse(fixture("whatsapp-button-reply.json"))[0]?.text).toBe("Yes");
    const stamped = JSON.parse(new TextDecoder().decode(fixture("whatsapp-button-reply.json").body).replace('"option_1"', '"option_1@1767607200000"')) as unknown;
    expect(channel.parse({ headers: {}, query: {}, body: new TextEncoder().encode(JSON.stringify(stamped)) })[0]).toMatchObject({ text: "Yes", askedAt: "2026-01-05T10:00:00.000Z" });
    // A reaction and a broken entry are not messages; the others still are.
    expect(channel.parse(fixture("whatsapp-media.json")).map(({ text, attachment }) => [text, attachment])).toEqual([
      ["", "audio"],
      ["Look at this", "image"],
      ["", "location"],
      ["", "other"],
    ]);
    expect(channel.parse(fixture("whatsapp-media.json")).map(({ mediaId }) => mediaId)).toEqual(["1", "2", undefined, undefined]);
    expect(channel.parse(fixture("whatsapp-status.json"))).toEqual([]);
  });

  describe("files", () => {
    const signal = new AbortController().signal;
    const VOICE = { bytes: Buffer.from("OggS voice"), mediaType: "audio/ogg; codecs=opus" };
    const having = (file: Parameters<FakeWhatsApp["files"]["set"]>[1]) => {
      const fake = new FakeWhatsApp();
      fake.files.set("77", file);
      return { fake, channel: whatsappWith(fake) };
    };

    it("gives a voice message, and the kind that it is", async () => {
      const { channel: one } = having(VOICE);
      const media = await one.media("77", { maxBytes: 1000, signal });
      expect([Buffer.from(media.bytes).toString(), media.mediaType]).toEqual(["OggS voice", "audio/ogg"]);
    });

    it("does not take one that is too large, whatever its size says", async () => {
      for (const size of [5000, 1]) {
        const { channel: one } = having({ ...VOICE, bytes: Buffer.alloc(5000), size });
        await expect(one.media("77", { maxBytes: 1000, signal })).rejects.toMatchObject({ code: "invalid_input" });
      }
    });

    it.each(["https://files.attacker.test/77", "http://lookaside.fbsbx.com/77", "https://fbsbx.com.attacker.test/77", "https://evilfbsbx.com/77"])("never sends the token to %s", async (url) => {
      const { fake, channel: one } = having({ ...VOICE, url });
      await expect(one.media("77", { maxBytes: 1000, signal })).rejects.toMatchObject({ code: "unavailable" });
      expect(fake.urls).toHaveLength(1);
    });

    it("says what failed without the token and without the address", async () => {
      const { fake, channel: one } = having(VOICE);
      await expect(one.media("78", { maxBytes: 1000, signal })).rejects.toThrow("HTTP 404");
      fake.failNext({ throws: "timeout" });
      await expect(one.media("77", { maxBytes: 1000, signal })).rejects.toMatchObject({ code: "unavailable", message: "The provider did not give the file" });
    });

    it("a message with an id that is not one of Meta still arrives", () => {
      const extra = { type: "image", image: { id: "../../me", caption: "Look" } };
      const [message] = channel.parse(fakeWhatsApp.webhook([{ id: "wamid.X", from: "15125550142", at: clock.now(), extra }]));
      expect(message).toMatchObject({ text: "Look", attachment: "image" });
      expect(message?.mediaId).toBeUndefined();
    });
  });

  it("ignores what is for another number, and what is not JSON", () => {
    const other = new WhatsAppChannel({ appSecret: "a", verifyToken: "b", accessToken: "c", phoneNumberId: "999", clock });
    expect(other.parse(fixture("whatsapp-text.json"))).toEqual([]);
    expect(channel.parse({ headers: {}, body: Buffer.from("not json"), query: {} })).toEqual([]);
  });

  it("answers the check of the webhook only with its verify token", () => {
    const query = { "hub.mode": "subscribe", "hub.challenge": "1158201444" };
    expect(channel.verifySubscription({ ...query, "hub.verify_token": fakeWhatsApp.verifyToken })).toBe("1158201444");
    expect(() => channel.verifySubscription({ ...query, "hub.verify_token": "wrong" })).toThrow("verify token");
  });

  it("sends buttons when they fit, and a list when they do not", async () => {
    const fake = new FakeWhatsApp();
    const sender = whatsappWith(fake);
    await sender.send(message("15125550142", "Shall I book it?", ["Yes", "No"]));
    await sender.send(message("15125550142", "x".repeat(1100), ["Yes", "No"]));
    expect(fake.sent[0]).toEqual({ to: "15125550142", text: "Shall I book it?", buttons: ["Yes", "No"] });
    expect(fake.sent[1]?.buttons).toEqual([]);
    expect(fake.sent[1]?.text).toContain("1. Yes\n2. No");
    expect(fake.urls[0]).toBe("https://graph.facebook.com/v23.0/100000000000001/messages");
  });

  it.each([
    ["outside the window of 24 hours", { status: 400, body: { error: { code: 131047 } } }, "forbidden"],
    ["restricted because people blocked the number: trying again makes it worse", { status: 400, body: { error: { code: 131048 } } }, "forbidden"],
    ["too fast", { status: 400, body: { error: { code: 130429 } } }, "rate_limited"],
    ["a wrong key", { status: 401, body: { error: { code: 190 } } }, "unauthorized"],
    ["the provider is down", { status: 500, body: {} }, "unavailable"],
    ["no connection", { throws: "refused" as const }, "unavailable"],
    ["no answer: nobody knows", { throws: "timeout" as const }, "timeout"],
  ])("says what happened: %s", async (_, fault, code) => {
    const fake = new FakeWhatsApp();
    fake.failNext(fault);
    expect(await codeOf(whatsappWith(fake).send(message("15125550142")))).toBe(code);
    expect(fake.sent).toEqual([]);
  });
});

describe("Telegram", () => {
  const fake = new FakeTelegram();
  const channel = new TelegramChannel({ botToken: fake.botToken, secretToken: fake.secretToken, clock, fetch: fake.fetch });

  it("reads a text, a voice note, a photo and a pressed button, and nothing of a group", () => {
    expect(channel.parse(fixture("telegram-text.json"))).toEqual([
      { externalId: "123456:1001", customer: { channelUserId: "5550142", name: "Laura Ficticia" }, text: "How much is the oven cleaning?", sentAt: "2026-01-05T10:00:00.000Z" },
    ]);
    expect(channel.parse(fixture("telegram-voice.json"))[0]).toMatchObject({ text: "", attachment: "audio" });
    expect(channel.parse(fixture("telegram-photo.json"))[0]).toMatchObject({ text: "Look at this", attachment: "image" });
    expect(channel.parse(fixture("telegram-callback.json"))[0]).toMatchObject({ externalId: "123456:1004", text: "Yes" });
    expect(channel.parse(fixture("telegram-group.json"))).toEqual([]);
    expect(channel.acknowledgement(fixture("telegram-callback.json"))).toEqual({ method: "answerCallbackQuery", callback_query_id: "900" });
    expect(channel.acknowledgement(fixture("telegram-text.json"))).toBeUndefined();
  });

  const paced = (waits: number[]) => {
    const bot = new FakeTelegram();
    const at = new ManualClock("2026-01-05T10:00:00Z");
    const wait = async (ms: number): Promise<void> => {
      waits.push(ms);
      at.advance(ms);
    };
    return { bot, channel: new TelegramChannel({ botToken: bot.botToken, secretToken: bot.secretToken, clock: at, fetch: bot.fetch, wait }) };
  };

  it("sends one message per second to a chat, and 30 per second in total", async () => {
    const waits: number[] = [];
    const { channel: sender } = paced(waits);
    await sender.send(message("1"));
    await sender.send(message("1"));
    expect(waits).toEqual([1000]);
    for (let chat = 2; chat <= 29; chat++) await sender.send(message(String(chat)));
    expect(waits).toEqual([1000]);
    for (let chat = 30; chat <= 61; chat++) await sender.send(message(String(chat)));
    expect(waits.length).toBeGreaterThan(1);
  });

  it("waits what Telegram asks for once, and leaves a long wait to the queue", async () => {
    const waits: number[] = [];
    const { bot, channel: sender } = paced(waits);
    bot.failNext({ status: 429, body: { ok: false, parameters: { retry_after: 2 } } });
    expect(await codeOf(sender.send(message("1")))).toBe("sent");
    expect(waits).toContain(2000);
    bot.failNext({ status: 429, body: { ok: false, parameters: { retry_after: 60 } } });
    expect(await codeOf(sender.send(message("2")))).toBe("rate_limited");
    expect(bot.sent).toHaveLength(1);
  });

  it("never puts the key of the bot in an error", async () => {
    const { bot, channel: sender } = paced([]);
    for (const fault of [{ status: 400, body: { description: bot.botToken } }, { throws: "timeout" as const }, { throws: "refused" as const }]) {
      bot.failNext(fault);
      const error = await sender.send(message("1")).catch((cause: unknown) => cause);
      expect(String((error as Error).message)).not.toContain(bot.botToken);
      expect((error as Error).cause).toBeUndefined();
    }
  });
});

describe("visitor tokens", () => {
  const claims = { tenantId: "bright-home" as TenantId, agentId: "support", visitorId: "visitor_1", origin: "https://bright-home.test", expiresAt: clock.now().getTime() / 1000 + 60 };

  it("is read only as it was signed, and until it expires", () => {
    const token = signVisitorToken(claims, "secret-one");
    expect(readVisitorToken(token, "secret-one", clock.now())).toEqual(claims);
    const [payload = "", signature = ""] = token.split(".");
    const changed = Buffer.from(Buffer.from(payload, "base64url").toString().replace("bright-home", "other-home")).toString("base64url");
    expect(() => readVisitorToken(`${changed}.${signature}`, "secret-one", clock.now())).toThrow("not valid");
    expect(() => readVisitorToken(token, "secret-two", clock.now())).toThrow("not valid");
    const later = new Date(clock.now().getTime() + 61_000);
    expect(() => readVisitorToken(token, "secret-one", later)).toThrow("expired");
    expect(readVisitorToken(token, "secret-one", later, { allowExpired: true }).visitorId).toBe("visitor_1");
  });
});

describe("long texts", () => {
  it("are cut where a person would, without losing words or breaking a character", () => {
    expect(splitText("One two. Three four. Five.", 12)).toEqual(["One two.", "Three four.", "Five."]);
    expect(splitText("First paragraph.\n\nSecond paragraph here.", 30)).toEqual(["First paragraph.", "Second paragraph here."]);
    expect(splitText("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
    for (const piece of splitText("😀".repeat(10), 5)) expect(piece.isWellFormed()).toBe(true);
    expect(splitText("   ", 5)).toEqual([]);
  });
});
