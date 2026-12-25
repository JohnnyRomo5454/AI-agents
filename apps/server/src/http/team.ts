/** The door of the business: the panel and the integrations. */
import { AppError, type TenantId } from "@ai-agents/contracts";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { closeConversation, decideByStaff, giveBack, replyAsStaff, takeOver } from "../flow/team.ts";
import type { Runtime } from "../runtime.ts";
import { checkPassword, hashPassword, sha256, withTenant } from "../secrets.ts";
import { apiKeyFor, authorize, SESSION_COOKIE } from "./auth.ts";
import { limitAddress, limitLogin } from "./limits.ts";
import type { AppContext, Routes } from "./routes.ts";
import * as answers from "./schemas.ts";

const loginBody = z.object({ business: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/), email: z.string().max(200), password: z.string().min(1).max(200) });
const passwordBody = z.object({ current: z.string().min(1).max(200), next: z.string().min(12, "it needs 12 characters or more").max(200) });
const listQuery = z.object({ status: z.enum(["ai", "waiting_human", "human", "closed"]).optional(), cursor: z.string().max(500).optional(), limit: z.coerce.number().int().min(1).max(200).optional() });
const takeBody = z.object({ force: z.boolean().optional() });
const replyBody = z.object({ text: z.string().trim().min(1).max(4000) });
const decisionBody = z.object({ approved: z.boolean() });
const keyBody = z.object({ name: z.string().trim().min(1).max(100), scopes: z.array(z.enum(["read", "write", "approve"])).min(1) });

export function teamRoutes(routes: Routes, runtime: Runtime): void {
  const { storage, settings, clock, token } = runtime;
  /** Compared when there is no such person, so the time does not say who exists. */
  const nobody = hashPassword(token());

  routes.add({ method: "post", path: "/v1/panel/login", summary: "Starts a session of the panel", door: "public", body: loginBody }, async (context, { body }) => {
    // A form of another site cannot send this type, so it cannot log a browser into somebody else's account.
    if (context.req.header("content-type")?.startsWith("application/json") !== true) throw new AppError("invalid_input", "Send the body as application/json");
    await limitAddress(runtime, context, "login", settings.limits.loginsPerMinute);
    const tenantId = body.business as TenantId;
    await limitLogin(runtime, body.business, body.email);
    const user = await storage.forServer(tenantId, (_, server) => server.users.byEmail(body.email));
    const matches = await checkPassword(body.password, user?.passwordHash ?? (await nobody));
    if (user === null || !matches) throw new AppError("unauthorized", "The business, the email or the password is wrong");

    const session = withTenant(tenantId, token());
    const csrfToken = token();
    const expiresAt = new Date(clock.now().getTime() + settings.sessionMs);
    await storage.forServer(tenantId, (_, server) => server.sessions.create(sha256(session), user.id, csrfToken, expiresAt.toISOString()));
    setCookie(context, SESSION_COOKIE, session, {
      httpOnly: true,
      sameSite: "Strict",
      secure: settings.secureCookies,
      path: "/",
      maxAge: Math.floor(settings.sessionMs / 1000),
    });
    return { user: { name: user.name, email: user.email, role: user.role }, csrfToken };
  });

  routes.add({ method: "post", path: "/v1/panel/logout", summary: "Ends the session", door: "staff", status: 204 }, async (context) => {
    const { tenantId } = await authorize(runtime, context, "read");
    const session = getCookie(context, SESSION_COOKIE);
    if (session !== undefined) await storage.forServer(tenantId, (_, server) => server.sessions.delete(sha256(session)));
    deleteCookie(context, SESSION_COOKIE, { path: "/" });
  });

  routes.add({ method: "post", path: "/v1/panel/password", summary: "Changes your own password, and ends your other sessions", door: "staff", body: passwordBody, answer: answers.ok }, async (context, { body }) => {
    const { tenantId, actor } = await authorize(runtime, context, "read");
    const session = getCookie(context, SESSION_COOKIE);
    const user = (await storage.forServer(tenantId, (_, server) => server.users.list())).find(({ id }) => actor === `user:${id}`);
    if (user === undefined || session === undefined) throw new AppError("forbidden", "Only a person who logged in has a password");
    // Everybody who tries a demo comes in with the same one.
    if (runtime.demoAccounts.some(({ business, email }) => business === tenantId && email === user.email)) throw new AppError("conflict", "The accounts of the demo keep their password");
    // Guessing it from an open session counts like guessing it at the door.
    await limitLogin(runtime, tenantId, user.email);
    if (!(await checkPassword(body.current, user.passwordHash))) throw new AppError("forbidden", "The current password is not right");
    const passwordHash = await hashPassword(body.next);
    await storage.forServer(tenantId, (_, server) => server.users.setPassword(user.id, passwordHash, sha256(session)));
    runtime.logger.info("A password was changed", { tenantId, actor });
    return { ok: true };
  });

  routes.add({ method: "get", path: "/v1/panel/me", summary: "Who is logged in", door: "staff", answer: answers.me }, async (context) => {
    const { tenantId, actor, role, csrfToken, permissions } = await authorize(runtime, context, "read");
    const business = await storage.getTenant(tenantId);
    const user = (await storage.forServer(tenantId, (_, server) => server.users.list())).find(({ id }) => actor === `user:${id}`);
    return {
      business: tenantId,
      businessName: business?.name ?? tenantId,
      actor,
      name: user?.name ?? "",
      email: user?.email ?? "",
      role: role ?? null,
      csrfToken: csrfToken ?? null,
      permissions: [...permissions],
    };
  });

  routes.add({ method: "get", path: "/v1/panel/demo", summary: "The test accounts of a demo. Empty anywhere else", door: "public", answer: answers.demoAccounts }, async () => ({
    accounts: [...runtime.demoAccounts],
  }));

  routes.add({ method: "get", path: "/v1/conversations", summary: "Conversations, latest first", door: "staff", query: listQuery }, async (context, { query }) => {
    const { tenantId } = await authorize(runtime, context, "read");
    const { status, ...page } = query;
    return storage.forTenant(tenantId, (store) =>
      store.conversations.list(status === undefined ? {} : { status }, {
        ...(page.cursor === undefined ? {} : { cursor: page.cursor }),
        ...(page.limit === undefined ? {} : { limit: page.limit }),
      }),
    );
  });

  routes.add({ method: "get", path: "/v1/conversations/:id", summary: "One conversation with its messages", door: "staff" }, async (context, { param }) => {
    const { tenantId } = await authorize(runtime, context, "read");
    return storage.forServer(tenantId, async (store, server) => {
      const conversation = await store.conversations.get(param("id"));
      if (conversation === null) throw new AppError("not_found", "There is no such conversation");
      return {
        conversation,
        messages: await server.inbox.messages(conversation.id, 200),
        unsent: (await server.deliveries.unsent(conversation.id)).map(({ messageId, part, status, reason }) => ({ messageId, part, status, reason: reason ?? null })),
      };
    });
  });

  routes.add({ method: "post", path: "/v1/conversations/:id/take", summary: "A person takes the conversation", door: "staff", body: takeBody }, async (context, { body, param }) => {
    const { tenantId, actor } = await authorize(runtime, context, "write");
    const conversation = await takeOver(runtime, tenantId, param("id"), actor, body.force ?? false);
    runtime.logger.info("A person takes the conversation", { tenantId, conversationId: conversation.id, actor });
    return { conversation };
  });

  const action = (name: string, summary: string, run: typeof giveBack) =>
    routes.add({ method: "post", path: `/v1/conversations/:id/${name}`, summary, door: "staff" }, async (context, { param }) => {
      const { tenantId, actor } = await authorize(runtime, context, "write");
      const conversation = await run(runtime, tenantId, param("id"));
      runtime.logger.info(summary, { tenantId, conversationId: conversation.id, actor });
      return { conversation };
    });
  action("release", "The conversation goes back to the agent", giveBack);
  action("close", "The conversation is closed", closeConversation);

  routes.add(
    { method: "post", path: "/v1/conversations/:id/reply", summary: "A person answers. Needs the header Idempotency-Key", door: "staff", body: replyBody, status: 202 },
    async (context: AppContext, { body, param }) => {
      const { tenantId, actor } = await authorize(runtime, context, "write");
      const key = context.req.header("idempotency-key") ?? "";
      if (!/^[\w.:-]{1,100}$/.test(key)) throw new AppError("invalid_input", "Send an Idempotency-Key header: it is what prevents sending a reply twice");
      return replyAsStaff(runtime, tenantId, param("id"), body.text, key, actor);
    },
  );

  routes.add(
    { method: "post", path: "/v1/conversations/:id/approvals/:approvalId", summary: "Approves or rejects what waits for the team", door: "staff", body: decisionBody, status: 202 },
    async (context, { body, param }) => {
      const { tenantId, actor } = await authorize(runtime, context, "approve");
      await decideByStaff(runtime, tenantId, param("id"), param("approvalId"), body.approved);
      runtime.logger.info("Approval decided", { tenantId, conversationId: param("id"), actor, approved: body.approved });
      return { queued: true };
    },
  );

  routes.add({ method: "get", path: "/v1/panel/api-keys", summary: "API keys of the business", door: "staff", answer: answers.apiKeys }, async (context) => {
    const { tenantId } = await authorize(runtime, context, "admin");
    const keys = await storage.forServer(tenantId, (_, server) => server.apiKeys.list());
    return { keys: keys.map(({ id, name, scopes, createdAt, revokedAt }) => ({ id, name, scopes, createdAt, revokedAt: revokedAt ?? null })) };
  });

  routes.add({ method: "post", path: "/v1/panel/api-keys", summary: "Creates an API key. It is shown only once", door: "staff", body: keyBody, answer: answers.newApiKey, status: 201 }, async (context, { body }) => {
    const { tenantId } = await authorize(runtime, context, "admin");
    const [id, secret] = [token().replace(/\W/g, "").slice(0, 16), token()];
    await storage.forServer(tenantId, (_, server) => server.apiKeys.create({ id, name: body.name, keyHash: sha256(secret), scopes: body.scopes }));
    return { id, key: apiKeyFor(tenantId, id, secret) };
  });

  routes.add({ method: "delete", path: "/v1/panel/api-keys/:id", summary: "Revokes an API key", door: "staff", status: 204 }, async (context, { param }) => {
    const { tenantId } = await authorize(runtime, context, "admin");
    const revoked = await storage.forServer(tenantId, (_, server) => server.apiKeys.revoke(param("id")));
    if (!revoked) throw new AppError("not_found", "There is no such active key");
  });
}
