/*
 * The signed webhook that n8n, Make, Zapier or a server of the business receives.
 *
 * Headers:  x-webhook-id         the same for every try of one delivery, to ignore repeats
 *           x-webhook-timestamp  seconds since 1970
 *           x-webhook-signature  "sha256=" + HMAC-SHA256 in hex of "<timestamp>.<body>" with the shared secret
 */
import { AppError, type Clock } from "@ai-agents/contracts";
import { signHmac, verifyHmac } from "@ai-agents/core";
import { guardedFetch } from "./http/guarded.ts";
import { call, type CallOptions } from "./http/request.ts";

export interface WebhookTarget {
  url: string;
  secret: string;
}

export interface WebhookOptions extends CallOptions {
  clock: Clock;
}

/** A signature is good for this long, so a captured delivery cannot be replayed later. */
const TOLERANCE_SECONDS = 300;

/**
 * Sends `payload` as JSON and gives back the JSON of the answer. `id` names the delivery: the receiver sees the
 * same one when it is tried again. Without a `fetch` of its own, addresses inside the network are refused.
 */
export async function sendWebhook({ url, secret }: WebhookTarget, payload: unknown, id: string, { clock, fetch = guardedFetch(), timeoutMs }: WebhookOptions): Promise<unknown> {
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(clock.now().getTime() / 1000));
  return call(
    {
      method: "POST",
      url,
      headers: {
        "content-type": "application/json",
        // A header cannot carry any character.
        "x-webhook-id": encodeURIComponent(id),
        "x-webhook-timestamp": timestamp,
        "x-webhook-signature": `sha256=${signHmac(`${timestamp}.${body}`, secret)}`,
      },
      body,
    },
    { fetch, ...(timeoutMs === undefined ? {} : { timeoutMs }) },
  );
}

/** For whoever receives: throws unless the delivery is signed with the secret and recent. */
export function verifyWebhook({ body, header, secret, clock }: { body: string; header: (name: string) => string | null | undefined; secret: string; clock: Clock }): void {
  const timestamp = header("x-webhook-timestamp") ?? "";
  const signature = header("x-webhook-signature")?.replace(/^sha256=/, "");
  if (!verifyHmac({ payload: `${timestamp}.${body}`, signature, secret })) throw new AppError("unauthorized", "The signature is not right");
  if (!(Math.abs(clock.now().getTime() / 1000 - Number(timestamp)) <= TOLERANCE_SECONDS)) throw new AppError("unauthorized", "The delivery is too old");
}
