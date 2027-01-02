/** Where WhatsApp and Telegram deliver. The tenant in the address is proved by the signature of its own connection. */
import { AppError, type RawRequest } from "@ai-agents/contracts";
import { TelegramChannel, WhatsAppChannel } from "@ai-agents/channels";
import { receive } from "../flow/receive.ts";
import { takeCall } from "../phone/whatsapp-call.ts";
import { connectionChannel, type Runtime } from "../runtime.ts";
import { splitTenant, withTenant } from "../secrets.ts";
import { isOverLimit, limit } from "./limits.ts";
import type { AppContext, Input, Routes } from "./routes.ts";

/** What is written in the panel of the provider. */
export const webhookPath = (channel: "whatsapp" | "telegram", tenantId: Parameters<typeof withTenant>[0], connectionId: string): string =>
  `/v1/webhooks/${channel}/${withTenant(tenantId, connectionId)}`;

async function connectionOf(runtime: Runtime, kind: "whatsapp" | "telegram", address: string) {
  const unknown = new AppError("unauthorized", "There is no such webhook");
  const parsed = splitTenant(address, 1);
  if (parsed === undefined) throw unknown;
  const connection = await runtime.storage.forServer(parsed.tenantId, (_, server) => server.connections.get(parsed.rest[0] ?? ""));
  if (connection?.channel !== kind) throw unknown;
  return { tenantId: parsed.tenantId, connection, channel: connectionChannel(runtime, connection) };
}

const requestOf = (context: AppContext, { raw }: Input<unknown, unknown>): RawRequest => ({ headers: context.req.header(), body: raw, query: context.req.query() });

export function webhookRoutes(routes: Routes, runtime: Runtime): void {
  async function deliver(kind: "whatsapp" | "telegram", context: AppContext, input: Input<unknown, unknown>) {
    const { tenantId, connection, channel } = await connectionOf(runtime, kind, input.param("address"));
    const request = requestOf(context, input);
    await channel.verify(request);

    for (const message of channel.parse(request)) {
      // Refused as a whole: the provider delivers it again later.
      await limit(runtime, tenantId, "messages", runtime.settings.limits.tenantPerMinute);
      // One person who floods is left unanswered, and the others of the same delivery are not.
      if (await isOverLimit(runtime, tenantId, `${kind}:${message.customer.channelUserId}`, runtime.settings.limits.visitorPerMinute)) {
        runtime.logger.warn("Messages of one person over the limit were dropped", { tenantId, channel: kind });
        continue;
      }
      await receive(runtime, { tenantId, agentId: connection.agentId, channel: kind, connectionId: connection.id, message });
    }
    return { tenantId, connection, channel, request };
  }

  routes.add(
    { method: "get", path: "/v1/webhooks/whatsapp/:address", summary: "Verification of the webhook of WhatsApp", door: "provider" },
    async (context, input) => {
      const { channel } = await connectionOf(runtime, "whatsapp", input.param("address"));
      if (!(channel instanceof WhatsAppChannel)) throw new AppError("unauthorized", "There is no such webhook");
      return context.text(channel.verifySubscription(context.req.query()));
    },
  );

  routes.add({ method: "post", path: "/v1/webhooks/whatsapp/:address", summary: "Messages, calls and receipts of WhatsApp", door: "provider" }, async (context, input) => {
    const { tenantId, connection, channel, request } = await deliver("whatsapp", context, input);
    if (channel instanceof WhatsAppChannel) {
      for (const call of channel.parseCalls(request)) await takeCall(runtime, { tenantId, connectionId: connection.id, channel }, call);
    }
    return { received: true };
  });

  routes.add({ method: "post", path: "/v1/webhooks/telegram/:address", summary: "Updates of Telegram", door: "provider" }, async (context, input) => {
    const { channel, request } = await deliver("telegram", context, input);
    // The answer to the webhook can carry one call: the one that stops the spinner of a pressed button.
    return (channel instanceof TelegramChannel ? channel.acknowledgement(request) : undefined) ?? { received: true };
  });
}
