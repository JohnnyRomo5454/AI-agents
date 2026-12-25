/** What only the owner changes: the team, the keys, the channels, the widget, the cap and how long data is kept. */
import { AppError, type TenantId } from "@ai-agents/contracts";
import { z } from "zod";
import { connectChannel, connectionSchema } from "../connect-channel.ts";
import type { Runtime } from "../runtime.ts";
import { newPassword, replacePassword } from "../passwords.ts";
import { hashPassword } from "../secrets.ts";
import { authorize } from "./auth.ts";
import { budgetOf } from "./panel.ts";
import type { Routes } from "./routes.ts";
import * as answers from "./schemas.ts";
import { webhookPath } from "./webhooks.ts";
import { widgetKey } from "./widget.ts";

const businessBody = z.object({ name: z.string().trim().min(1).max(200), retentionDays: z.int().min(1).max(3650).nullable() });
const budgetBody = z.object({ dailyBudgetUsd: z.number().min(0).max(100_000), alertShare: z.number().min(0.01).max(1) });
const memberBody = z.object({ name: z.string().trim().min(1).max(100), email: z.email().max(200), role: answers.role });
const roleBody = z.object({ role: answers.role });
const origin = z
  .string()
  .max(200)
  .regex(/^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i, "write the site as https://www.example.test, without a path");
const widgetBody = z.object({ agentId: z.string().min(1).max(64), allowedOrigins: z.array(origin).min(1).max(20) });
const channelBody = z.object({ connection: z.record(z.string(), z.unknown()) });

export function settingsRoutes(routes: Routes, runtime: Runtime): void {
  const { storage, token } = runtime;

  const settingsOf = async (tenantId: TenantId) => {
    const business = await storage.getTenant(tenantId);
    if (business === null) throw new AppError("not_found", "There is no such business");
    return business;
  };

  routes.add({ method: "get", path: "/v1/panel/settings", summary: "Everything that the owner can change", door: "staff", answer: answers.settings }, async (context) => {
    const { tenantId, actor } = await authorize(runtime, context, "admin");
    const business = await settingsOf(tenantId);
    const { dailyBudgetUsd, alertShare } = await budgetOf(runtime, tenantId);
    return storage.forServer(tenantId, async (_, server) => ({
      business: { name: business.name, retentionDays: business.retentionDays, dailyBudgetUsd, alertShare },
      team: (await server.users.list()).map(({ id, name, email, role }) => ({ id, name, email, role, isMe: actor === `user:${id}` })),
      keys: (await server.apiKeys.list()).map(({ id, name, scopes, createdAt, revokedAt }) => ({ id, name, scopes, createdAt, revokedAt: revokedAt ?? null })),
      widgets: (await server.widgetKeys.list()).map((widget) => ({ ...widget, key: widgetKey(tenantId, widget.id) })),
      channels: (await server.connections.list()).map(({ id, channel, agentId }) => ({ id, channel, agentId, path: webhookPath(channel, tenantId, id) })),
      agents: (await server.panel.agents()).map(({ blueprint }) => ({ id: blueprint.id, name: blueprint.name })),
    }));
  });

  routes.add({ method: "post", path: "/v1/panel/settings", summary: "Changes the name of the business and how long data is kept", door: "staff", body: businessBody, answer: answers.ok }, async (context, { body }) => {
    const { tenantId, actor } = await authorize(runtime, context, "admin");
    await storage.changeTenant(tenantId, body);
    runtime.logger.info("The settings of the business changed", { tenantId, actor, retentionDays: body.retentionDays });
    return { ok: true };
  });

  routes.add({ method: "post", path: "/v1/panel/budget", summary: "Sets the daily cap and from how much to warn", door: "staff", body: budgetBody, answer: answers.ok }, async (context, { body }) => {
    const { tenantId, actor } = await authorize(runtime, context, "admin");
    await storage.changeTenant(tenantId, body);
    runtime.logger.info("The daily budget changed", { tenantId, actor, dailyBudgetUsd: body.dailyBudgetUsd });
    return { ok: true };
  });

  // ---------------------------------------------------------------- team

  routes.add({ method: "post", path: "/v1/panel/team", summary: "Adds somebody to the team. Their password is shown only once", door: "staff", body: memberBody, answer: answers.newMember, status: 201 }, async (context, { body }) => {
    const { tenantId } = await authorize(runtime, context, "admin");
    const id = runtime.ids("user");
    const password = newPassword(token);
    const passwordHash = await hashPassword(password);
    await storage.forServer(tenantId, async (_, server) => {
      await server.users.lock();
      if ((await server.users.byEmail(body.email)) !== null) throw new AppError("conflict", "Somebody of the team already has that email");
      await server.users.save({ id, ...body, passwordHash });
    });
    return { id, password };
  });

  /** A business always keeps an owner, and nobody takes their own access away by mistake. */
  const changeMember = (tenantId: TenantId, actor: string, id: string, change: "owner" | "agent" | "viewer" | "removed"): Promise<void> =>
    storage.forServer(tenantId, async (_, server) => {
      await server.users.lock();
      const team = await server.users.list();
      const member = team.find((one) => one.id === id);
      if (member === undefined) throw new AppError("not_found", "There is no such person in the team");
      if (actor === `user:${id}`) throw new AppError("conflict", "Ask another owner to change your own access");
      if (member.role === "owner" && change !== "owner" && team.filter(({ role }) => role === "owner").length === 1) {
        throw new AppError("conflict", "The business needs at least one owner");
      }
      if (change === "removed") await server.users.remove(id);
      else await server.users.save({ ...member, role: change });
    });

  routes.add({ method: "post", path: "/v1/panel/team/:id/role", summary: "Changes what somebody can do", door: "staff", body: roleBody, answer: answers.ok }, async (context, { body, param }) => {
    const { tenantId, actor } = await authorize(runtime, context, "admin");
    await changeMember(tenantId, actor, param("id"), body.role);
    return { ok: true };
  });

  routes.add({ method: "post", path: "/v1/panel/team/:id/password", summary: "Gives a new password to somebody who forgot theirs, and ends their sessions. It is shown only once", door: "staff", answer: answers.newPassword }, async (context, { param }) => {
    const { tenantId, actor } = await authorize(runtime, context, "admin");
    const id = param("id");
    if (actor === `user:${id}`) throw new AppError("conflict", "Change your own password with the one you have");
    const password = await replacePassword(runtime, tenantId, { id });
    runtime.logger.info("Somebody of the team got a new password", { tenantId, actor, userId: id });
    return { password };
  });

  routes.add({ method: "delete", path: "/v1/panel/team/:id", summary: "Removes somebody from the team, and ends their sessions", door: "staff", status: 204 }, async (context, { param }) => {
    const { tenantId, actor } = await authorize(runtime, context, "admin");
    await changeMember(tenantId, actor, param("id"), "removed");
  });

  // ---------------------------------------------------------------- widget and channels

  routes.add({ method: "post", path: "/v1/panel/widgets", summary: "Creates a widget for some sites", door: "staff", body: widgetBody, answer: answers.newId, status: 201 }, async (context, { body }) => {
    const { tenantId } = await authorize(runtime, context, "admin");
    const id = runtime.ids("widget");
    await storage.forServer(tenantId, async ({ agents }, server) => {
      if ((await agents.get(body.agentId)) === null) throw new AppError("not_found", "There is no such assistant");
      await server.widgetKeys.save({ id, ...body });
    });
    return { id };
  });

  routes.add({ method: "delete", path: "/v1/panel/widgets/:id", summary: "Removes a widget: it stops working at once", door: "staff", status: 204 }, async (context, { param }) => {
    const { tenantId } = await authorize(runtime, context, "admin");
    const removed = await storage.forServer(tenantId, (_, server) => server.widgetKeys.remove(param("id")));
    if (!removed) throw new AppError("not_found", "There is no such widget");
  });

  routes.add({ method: "post", path: "/v1/panel/channels", summary: "Connects a WhatsApp number or a Telegram bot. The keys are stored encrypted and never shown", door: "staff", body: channelBody, answer: answers.newChannel, status: 201 }, async (context, { body }) => {
    const { tenantId } = await authorize(runtime, context, "admin");
    // The business of the credential, whatever the body says.
    const parsed = connectionSchema.safeParse({ ...body.connection, tenantId });
    if (!parsed.success) throw new AppError("invalid_input", z.prettifyError(parsed.error));
    const { connectionId, path } = await connectChannel(runtime, parsed.data);
    return { id: connectionId, path };
  });

  routes.add({ method: "delete", path: "/v1/panel/channels/:id", summary: "Disconnects a channel and deletes its keys", door: "staff", status: 204 }, async (context, { param }) => {
    const { tenantId } = await authorize(runtime, context, "admin");
    const removed = await storage.forServer(tenantId, (_, server) => server.connections.remove(param("id")));
    if (!removed) throw new AppError("not_found", "There is no such channel");
  });
}
