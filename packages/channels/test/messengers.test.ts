import type { AppError } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { EmailMessenger, readSms, SmsMessenger, TelegramMessenger, WhatsAppMessenger } from "../src/index.ts";
import { FakeResend, FakeTelegram, FakeTwilio, FakeWhatsApp, messengerContract, type MessengerFixture } from "../src/testing/index.ts";

const clock = new ManualClock("2026-01-05T10:00:00Z");
const fixtureOf = (fake: FakeTelegram | FakeResend | FakeTwilio | FakeWhatsApp, rest: Pick<MessengerFixture, "messenger" | "to" | "secrets">): MessengerFixture => ({ ...rest, delivered: () => fake.sent, failNext: (fault) => fake.failNext(fault) });

function telegram() {
  const fake = new FakeTelegram();
  return { fake, ...fixtureOf(fake, { messenger: new TelegramMessenger({ botToken: fake.botToken, clock, fetch: fake.fetch, wait: async () => undefined }), to: "-1005550142", secrets: [fake.botToken] }) };
}
function email() {
  const fake = new FakeResend();
  return { fake, ...fixtureOf(fake, { messenger: new EmailMessenger({ apiKey: fake.apiKey, from: "Arce <calls@arce.test>", clock, fetch: fake.fetch }), to: "owner@arce.test", secrets: [fake.apiKey] }) };
}
function whatsapp() {
  const fake = new FakeWhatsApp();
  const { accessToken, phoneNumberId } = fake;
  return { fake, ...fixtureOf(fake, { messenger: new WhatsAppMessenger({ accessToken, phoneNumberId, clock, template: { name: "call_notice", language: "es" }, fetch: fake.fetch }), to: "+1 604 555 0142", secrets: [accessToken] }) };
}
function sms() {
  const fake = new FakeTwilio();
  const { accountSid, authToken, from } = fake;
  return { fake, ...fixtureOf(fake, { messenger: new SmsMessenger({ accountSid, authToken, from, clock, fetch: fake.fetch }), to: "+16045550142", secrets: [authToken, accountSid] }) };
}

describe.each([
  ["telegram", telegram],
  ["email", email],
  ["whatsapp", whatsapp],
  ["sms", sms],
])("messenger contract: %s", (_, create) => {
  for (const { name, run } of messengerContract) it(name, () => run(create()));
});

const say = (to: string, text: string, more: { subject?: string; values?: string[]; key?: string } = {}) => ({ to, text, idempotencyKey: more.key ?? "k1", ...(more.subject === undefined ? {} : { subject: more.subject }), ...(more.values === undefined ? {} : { values: more.values }) });
const codeOf = async (work: Promise<unknown>): Promise<Pick<AppError, "code" | "retryable"> | "sent"> =>
  work.then(
    () => "sent" as const,
    ({ code, retryable }: AppError) => ({ code, retryable }),
  );

describe("email", () => {
  it("is one, however many times the same request is made, and can be asked again when nobody knows", async () => {
    const { fake, messenger, to } = email();
    fake.failNext({ throws: "timeout" });
    expect(await codeOf(messenger.send(say(to, "Hi")))).toEqual({ code: "timeout", retryable: true });
    await messenger.send(say(to, "Hi"));
    await messenger.send(say(to, "Hi"));
    await messenger.send(say(to, "Hi", { key: "k2" }));
    expect(fake.emails).toHaveLength(2);
  });

  it("has a subject of one line, whatever was said in the call", async () => {
    const { fake, messenger, to } = email();
    await messenger.send(say(to, "Hi", { subject: "Laura\r\nBcc: everybody@example.test" }));
    expect(fake.emails[0]?.subject).toBe("Laura Bcc: everybody@example.test");
  });

  it.each([
    [409, "concurrent_idempotent_requests", "rate_limited"],
    [429, "rate_limit_exceeded", "rate_limited"],
    [403, "validation_error", "forbidden"],
    [422, "missing_required_field", "invalid_input"],
  ])("%s %s is %s", async (status, name, code) => {
    const { fake, messenger, to } = email();
    fake.failNext({ status, body: { statusCode: status, name, message: "x" } });
    expect(await codeOf(messenger.send(say(to, "Hi")))).toMatchObject({ code });
  });
});

describe("WhatsApp", () => {
  it("sends the values of the approved template, each in one line and none empty", async () => {
    const { fake, messenger, to } = whatsapp();
    await messenger.send(say(to, "ignored", { values: ["Limpieza Arce", "Ana López\n(604) 555-0142", "", "a      b"] }));
    expect(fake.sent).toEqual([{ to: "16045550142", text: "call_notice (es) | Limpieza Arce | Ana López (604) 555-0142 | - | a b", buttons: [] }]);
  });

  it("can send a template that has no values", async () => {
    const { fake, messenger, to } = whatsapp();
    await messenger.send(say(to, "ignored", { values: [] }));
    expect(fake.sent[0]?.text).toBe("call_notice (es)");
  });
});

describe("SMS", () => {
  it("does not insist with somebody who asked for no more", async () => {
    const { fake, messenger, to } = sms();
    fake.stopped.add(to);
    expect(await codeOf(messenger.send(say(to, "Hi")))).toEqual({ code: "forbidden", retryable: false });
  });

  it("does not send again what nobody knows whether it arrived", async () => {
    const { fake, messenger, to } = sms();
    fake.failNext({ throws: "timeout" });
    expect(await codeOf(messenger.send(say(to, "Hi")))).toEqual({ code: "timeout", retryable: false });
    fake.failNext({ status: 201, body: {} });
    expect(await codeOf(messenger.send(say(to, "Hi")))).toEqual({ code: "timeout", retryable: false });
  });

  it("uses a messaging service when it is given one", async () => {
    const { fake } = sms();
    const bodies: string[] = [];
    const messenger = new SmsMessenger({ accountSid: fake.accountSid, authToken: fake.authToken, from: "MG123", clock, fetch: (url, init) => (bodies.push(init?.body as string), fake.fetch(url, init)) });
    await messenger.send(say("+16045550142", "Hi & bye"));
    expect(Object.fromEntries(new URLSearchParams(bodies[0]))).toEqual({ To: "+16045550142", MessagingServiceSid: "MG123", Body: "Hi & bye" });
  });

  const url = "https://calls.arce.test/v1/texts/arce?x=1";
  it("reads what somebody answers, only when Twilio signed it for that address", () => {
    const { fake } = sms();
    const { authToken } = fake;
    const request = fake.webhook(url, { From: "+16045550142", Body: "¿Pueden venir el martes?" });
    expect(readSms(request, { authToken, url })).toEqual({ id: "SM_IN_1", from: "+16045550142", text: "¿Pueden venir el martes?" });
    for (const wrong of [{ authToken: "other", url }, { authToken: "", url }, { authToken, url: url.replace("https", "http") }]) expect(() => readSms(request, wrong)).toThrow("not valid");
    expect(() => readSms({ ...request, body: Buffer.from(`${Buffer.from(request.body).toString()}&Body=yes`) }, { authToken, url })).toThrow("not valid");
    expect(() => readSms({ ...request, headers: {} }, { authToken, url })).toThrow("not valid");
  });

  it.each([
    ["STOP", "stop"],
    ["Stop.", "stop"],
    ["Alto", "stop"],
    ["¡Basta!", "stop"],
    ["start", "start"],
    ["Stop by at five", undefined],
    ["Quiero parar la fuga", undefined],
    ["", undefined],
  ])("%o asks for: %s", (text, asks) => {
    const { fake } = sms();
    expect(readSms(fake.webhook(url, { From: "+16045550142", Body: text }), { authToken: fake.authToken, url }).asks).toBe(asks);
  });

  it("believes Twilio about words that we do not know", () => {
    const { fake } = sms();
    expect(readSms(fake.webhook(url, { From: "+16045550142", Body: "arret", OptOutType: "STOP" }), { authToken: fake.authToken, url }).asks).toBe("stop");
  });
});
