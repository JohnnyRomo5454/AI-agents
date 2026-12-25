/** The public door of the website: a key per agent, the allowed sites and a signed visitor. */
import { AppError, type TenantId } from "@ai-agents/contracts";
import { readVisitorToken, signVisitorToken, WebChannel, type VisitorClaims } from "@ai-agents/channels";
import type { LiveEvent } from "@ai-agents/storage";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { receive } from "../flow/receive.ts";
import { toWeb, type Runtime } from "../runtime.ts";
import { splitTenant, withTenant } from "../secrets.ts";
import { addressOf, limit, limitAddress } from "./limits.ts";
import { News, OpenStreams, type Follower } from "./streams.ts";
import type { AppContext, Routes } from "./routes.ts";

export const widgetKey = (tenantId: TenantId, id: string): string => `wk.${withTenant(tenantId, id)}`;

const sessionBody = z.object({ key: z.string().max(300), token: z.string().max(1000).optional(), language: z.enum(["en", "es"]).optional() });
const messageBody = z.object({
  /** Chosen by the widget: sending the same one again is the same message. */
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  text: z.string().max(16_000).refine((text) => text.trim() !== "", "is empty"),
});
const eventsQuery = z.object({ token: z.string().max(1000).optional(), after: z.coerce.number().int().min(0).optional() });

const HEARTBEAT_MS = 15_000;

export function widgetRoutes(routes: Routes, runtime: Runtime, closing: AbortSignal): void {
  const { storage, clock, serverSecret, settings } = runtime;

  const streams = new OpenStreams();
  const news = new News({ storage, pollMs: settings.streamPollMs });

  /** The owner can remove a widget, or one of its sites, long before the tokens that it gave run out. */
  const isStillAllowed = ({ tenantId, agentId, origin }: VisitorClaims): Promise<boolean> =>
    storage.forServer(tenantId, async (_, server) => (await server.widgetKeys.list()).some((key) => key.agentId === agentId && key.allowedOrigins.includes(origin)));

  /** A token is good only on the site where it was given. The browser says which site is asking. */
  async function visitor(context: AppContext, fromAddress?: string): Promise<VisitorClaims & { token: string }> {
    const token = /^Bearer (\S+)$/.exec(context.req.header("authorization") ?? "")?.[1] ?? fromAddress;
    if (token === undefined) throw new AppError("unauthorized", "There is no visitor token");
    const claims = readVisitorToken(token, serverSecret, clock.now());
    const origin = context.req.header("origin");
    if (origin !== undefined && origin !== claims.origin) throw new AppError("forbidden", "This token is of another site");
    if (origin !== undefined) context.header("access-control-allow-origin", origin);
    context.header("vary", "origin");
    if (!(await isStillAllowed(claims))) throw new AppError("unauthorized", "The widget of this token was removed");
    return { ...claims, token };
  }

  routes.add({ method: "post", path: "/v1/widget/session", summary: "Opens a visit of the widget", door: "public", body: sessionBody }, async (context, { body }) => {
    await limitAddress(runtime, context, "widget-session", settings.limits.ipPerMinute);
    const [prefix = "", ...rest] = body.key.split(".");
    const parsed = prefix === "wk" ? splitTenant(rest.join("."), 1) : undefined;
    const wrong = new AppError("unauthorized", "The key of the widget is not valid");
    if (parsed === undefined) throw wrong;
    const { tenantId } = parsed;

    const found = await storage.forServer(tenantId, async (store, server) => {
      const key = await server.widgetKeys.get(parsed.rest[0] ?? "");
      return key === null ? null : { key, blueprint: await store.agents.get(key.agentId) };
    });
    if (found === null || found.blueprint === null) throw wrong;
    const origin = context.req.header("origin") ?? "";
    if (!found.key.allowedOrigins.includes(origin)) throw new AppError("forbidden", "The widget cannot be used on this site");
    context.header("access-control-allow-origin", origin);
    context.header("vary", "origin");

    // The same visitor goes on with their conversation, also when their token is old.
    let visitorId: string | undefined;
    if (body.token !== undefined) {
      try {
        const before = readVisitorToken(body.token, serverSecret, clock.now(), { allowExpired: true });
        if (before.tenantId === tenantId && before.agentId === found.key.agentId) visitorId = before.visitorId;
      } catch {
        // A token that is not ours starts a new visit.
      }
    }
    const expiresAt = Math.floor((clock.now().getTime() + settings.visitorTokenMs) / 1000);
    const claims = { tenantId, agentId: found.key.agentId, visitorId: visitorId ?? `v_${runtime.token()}`, origin, expiresAt };
    const language = body.language !== undefined && found.blueprint.languages.includes(body.language) ? body.language : (found.blueprint.languages[0] ?? "en");
    return { token: signVisitorToken(claims, serverSecret), expiresAt: new Date(expiresAt * 1000).toISOString(), greeting: found.blueprint.greeting[language] };
  });

  routes.add(
    { method: "post", path: "/v1/widget/messages", summary: "Sends a message of the visitor", door: "visitor", body: messageBody, status: 202 },
    async (context, { raw }) => {
      const { tenantId, agentId, visitorId, token } = await visitor(context);
      await limitAddress(runtime, context, "widget", settings.limits.ipPerMinute);
      await limit(runtime, tenantId, `visitor:${visitorId}`, settings.limits.visitorPerMinute);
      await limit(runtime, tenantId, "messages", settings.limits.tenantPerMinute);

      const channel = new WebChannel({ secret: serverSecret, clock, publish: async () => undefined });
      const request = { headers: { authorization: `Bearer ${token}` }, body: raw, query: {} };
      await channel.verify(request);
      for (const message of channel.parse(request)) await receive(runtime, { tenantId, agentId, channel: "web", message });
      return { accepted: true };
    },
  );

  routes.add({ method: "get", path: "/v1/widget/conversation", summary: "What the visitor has said and received", door: "visitor" }, async (context) => {
    const { tenantId, visitorId, agentId } = await visitor(context);
    await limitAddress(runtime, context, "widget", settings.limits.ipPerMinute);
    return storage.forServer(tenantId, async (store, server) => {
      // Read first: what happens meanwhile comes again as an event, and is not lost.
      const cursor = await server.events.cursor(visitorId, agentId);
      const conversation = await store.conversations.findOpen("web", visitorId);
      if (conversation === null) return { status: null, cursor, messages: [] };
      const messages = await server.inbox.messages(conversation.id, 100);
      const options = await server.deliveries.optionsOf(messages.map(({ id }) => id));
      return {
        status: conversation.status,
        cursor,
        messages: messages.map((message) => toWeb(message, options.get(message.id))),
      };
    });
  });

  routes.add(
    { method: "get", path: "/v1/widget/events", summary: "Live events (SSE). Send Last-Event-ID to receive what was missed", door: "visitor", query: eventsQuery },
    async (context, { query }) => {
      // `EventSource` cannot send headers, so the token may come in the address.
      const claims = await visitor(context, query.token);
      const { tenantId, visitorId, agentId, expiresAt } = claims;
      await limitAddress(runtime, context, "widget", settings.limits.ipPerMinute);
      const last = Number(context.req.header("last-event-id") ?? query.after ?? 0);
      let after = Number.isSafeInteger(last) && last > 0 ? last : 0;

      const done = streams.open([
        { key: `visitor:${tenantId}:${visitorId}`, max: settings.streams.perVisitor },
        { key: `address:${addressOf(runtime, context)}`, max: settings.streams.perAddress },
      ]);

      // Some proxies keep an answer until it ends, and this one does not end.
      context.header("x-accel-buffering", "no");
      return streamSSE(context, async (stream) => {
        let chat: Follower | undefined;
        const end = (): void => chat?.close();
        const isOpen = (): boolean => !stream.aborted && !closing.aborted;
        const send = async (events: LiveEvent[]): Promise<boolean> => {
          for (const { seq, type, data } of events) {
            await stream.writeSSE({ id: String(seq), event: type, data: JSON.stringify(data) });
            after = seq;
          }
          return events.length > 0;
        };
        stream.onAbort(end);
        closing.addEventListener("abort", end, { once: true });
        try {
          // First what the visitor missed. From then on, its news come together with those of the other chats.
          let missed = true;
          while (missed && isOpen()) {
            missed = await send(await storage.forServer(tenantId, (_, server) => server.events.after(visitorId, agentId, after, 100)));
          }
          chat = news.follow(tenantId, { channelUserId: visitorId, agentId, after });
          while (isOpen()) {
            const leftMs = expiresAt * 1000 - clock.now().getTime();
            if (leftMs <= 0) return;
            if (await send(await chat.next(Math.min(HEARTBEAT_MS, leftMs)))) continue;
            if (!isOpen() || !(await isStillAllowed(claims))) return;
            await stream.write(": ping\n\n");
          }
        } finally {
          closing.removeEventListener("abort", end);
          end();
          done();
        }
      });
    },
  );
}
