import { AppError, type Channel, type Clock, type InboundMessage, type OutboundMessage, type RawRequest, type TenantId } from "@ai-agents/contracts";
import { constantTimeEqual, signHmac } from "@ai-agents/core";
import { z } from "zod";
import { bodyOf, headerOf } from "./http.ts";

/** Who a visitor of the widget is. The server writes it and signs it: the browser only carries it. */
export interface VisitorClaims {
  tenantId: TenantId;
  agentId: string;
  visitorId: string;
  /** The site where the widget was opened. */
  origin: string;
  /** Seconds since 1970. */
  expiresAt: number;
}

const claimsSchema = z.object({
  t: z.string().min(1).max(64),
  a: z.string().min(1).max(64),
  v: z.string().min(1).max(80),
  o: z.string().max(300),
  e: z.int(),
});

/** Another purpose, another signature: a token is never accepted as something else. */
const PURPOSE = "visitor.";

export function signVisitorToken({ tenantId, agentId, visitorId, origin, expiresAt }: VisitorClaims, secret: string): string {
  const payload = Buffer.from(JSON.stringify({ t: tenantId, a: agentId, v: visitorId, o: origin, e: expiresAt })).toString("base64url");
  return `${payload}.${signHmac(PURPOSE + payload, secret)}`;
}

/** `allowExpired` is only for giving the same visitor a new token. */
export function readVisitorToken(token: string, secret: string, now: Date, { allowExpired = false } = {}): VisitorClaims {
  const wrong = new AppError("unauthorized", "The visitor token is not valid");
  const [payload, signature, ...rest] = token.split(".");
  if (payload === undefined || signature === undefined || rest.length > 0 || !constantTimeEqual(signature, signHmac(PURPOSE + payload, secret))) throw wrong;
  const read = claimsSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  if (!read.success) throw wrong;
  const { t, a, v, o, e } = read.data;
  if (!allowExpired && e * 1000 <= now.getTime()) throw new AppError("unauthorized", "The visitor token expired");
  return { tenantId: t as TenantId, agentId: a, visitorId: v, origin: o, expiresAt: e };
}

const messageSchema = z.object({
  /** Given by the widget: sending it again is the same message. */
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  text: z.string().max(16_000),
});
export const webBodySchema = z.union([messageSchema, z.object({ messages: z.array(messageSchema).max(10) })]);

export interface WebOptions {
  secret: string;
  clock: Clock;
  /** Puts an answer where the visitor reads it. Must do nothing the second time with the same key. */
  publish: (message: OutboundMessage) => Promise<void>;
}

/** The widget of the website. Its signature is the token of the visitor. */
export class WebChannel implements Channel {
  readonly name = "web";
  readonly capabilities = { streaming: true, buttons: true, maxTextLength: 16_000 };
  readonly #options: WebOptions;

  constructor(options: WebOptions) {
    this.#options = options;
  }

  #claims(request: RawRequest): VisitorClaims {
    const token = /^Bearer (\S+)$/.exec(headerOf(request, "authorization") ?? "")?.[1];
    if (token === undefined) throw new AppError("unauthorized", "There is no visitor token");
    return readVisitorToken(token, this.#options.secret, this.#options.clock.now());
  }

  async verify(request: RawRequest): Promise<void> {
    this.#claims(request);
  }

  parse(request: RawRequest): InboundMessage[] {
    const { visitorId } = this.#claims(request);
    const read = webBodySchema.safeParse(bodyOf(request));
    if (!read.success) return [];
    const messages = "messages" in read.data ? read.data.messages : [read.data];
    const sentAt = this.#options.clock.now().toISOString();
    return messages.map(({ id, text }) => ({ externalId: `${visitorId}:${id}`, customer: { channelUserId: visitorId }, text, sentAt }));
  }

  async send(message: OutboundMessage): Promise<{ externalId: string }> {
    if (message.text.length > this.capabilities.maxTextLength) throw new AppError("invalid_input", "The message is too long for the web");
    await this.#options.publish(message);
    return { externalId: message.idempotencyKey };
  }
}
