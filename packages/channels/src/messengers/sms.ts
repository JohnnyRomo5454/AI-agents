import { createHmac } from "node:crypto";
import { AppError, type Clock, type Messenger, type RawRequest, type TextMessage } from "@ai-agents/contracts";
import { constantTimeEqual, fold } from "@ai-agents/core";
import { z } from "zod";
import { headerOf, postTo, refusal } from "../http.ts";
import { fit } from "./fit.ts";

/**
 * SMS through Twilio. Read on 2026-12-26:
 * - The message: https://www.twilio.com/docs/messaging/api/message-resource. It has no key against repeats.
 * - Who answered STOP: https://www.twilio.com/docs/api/errors/21610. By itself Twilio only understands words in English:
 *   https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out
 * - The signature of what it delivers: `lib/webhooks/webhooks.js` of https://www.npmjs.com/package/twilio/v/6.4.1
 *
 * In the United States the number has to be registered first (A2P 10DLC): without it the carriers drop the messages.
 */

/** Longer ones are paid as several. Twilio takes up to 1600. */
const MAX_TEXT = 640;
const ASKED_TO_STOP = 21610;

export interface SmsMessengerOptions {
  accountSid: string;
  authToken: string;
  /** A number of the account, "+15125550100", or a messaging service, "MG…". */
  from: string;
  clock: Clock;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class SmsMessenger implements Messenger {
  readonly name = "sms";
  readonly #options: SmsMessengerOptions;

  constructor(options: SmsMessengerOptions) {
    this.#options = options;
  }

  async send({ to, text }: TextMessage): Promise<{ externalId: string }> {
    const { accountSid, authToken, from, clock, fetch: request = fetch, timeoutMs = 10_000 } = this.#options;
    const answer = await postTo({
      url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      headers: { authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}` },
      body: new URLSearchParams({ To: to, ...(from.startsWith("MG") ? { MessagingServiceSid: from } : { From: from }), Body: fit(text, MAX_TEXT) }),
      fetch: request,
      timeoutMs,
      now: clock.now(),
    });
    const sent = z.object({ sid: z.string() }).safeParse(answer.body);
    if (answer.status < 300 && sent.success) return { externalId: sent.data.sid };
    const code = z.object({ code: z.number() }).safeParse(answer.body);
    if (code.success && code.data.code === ASKED_TO_STOP) throw new AppError("forbidden", "That person asked for no more messages");
    // It said yes without an id: asking again could send it twice.
    if (answer.status < 300) throw new AppError("timeout", "Twilio accepted the message and gave no id", { retryable: false });
    throw refusal(answer.status, code.success ? `, code ${code.data.code}` : "");
  }
}

export interface InboundSms {
  id: string;
  from: string;
  text: string;
  /** They want no more messages, or they want them again. The whole message is that word: "stop by at five" asks for nothing. */
  asks?: "stop" | "start";
}

const STOP = new Set(["stop", "stopall", "unsubscribe", "end", "quit", "revoke", "optout", "cancel", "alto", "parar", "basta", "baja"]);
const START = new Set(["start", "unstop", "seguir"]);

/** `url` is the public address that Twilio called, exactly as it is written in its console. */
export function readSms(request: RawRequest, { authToken, url }: { authToken: string; url: string }): InboundSms {
  const fields = new URLSearchParams(Buffer.from(request.body).toString("utf8"));
  const signed = [...new Set(fields.keys())].sort().reduce((text, name) => text + [...new Set(fields.getAll(name))].sort().map((value) => name + value).join(""), url);
  const expected = createHmac("sha1", authToken).update(signed, "utf8").digest("base64");
  if (authToken === "" || !constantTimeEqual(headerOf(request, "x-twilio-signature") ?? "", expected)) throw new AppError("unauthorized", "The signature of Twilio is not valid");
  const read = z.object({ MessageSid: z.string().min(1), From: z.string().min(1), Body: z.string().default(""), OptOutType: z.string().optional() }).safeParse(Object.fromEntries(fields));
  if (!read.success) throw new AppError("invalid_input", "Twilio sent something that is not a message");
  const { MessageSid: id, From: from, Body: text, OptOutType: type } = read.data;
  const word = fold(text).replace(/[^a-z]/g, "");
  const asks = type === "STOP" || STOP.has(word) ? "stop" : type === "START" || START.has(word) ? "start" : undefined;
  return { id, from, text, ...(asks === undefined ? {} : { asks }) };
}
