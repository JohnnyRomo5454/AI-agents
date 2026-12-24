/** Saves the keys of a WhatsApp number or a Telegram bot of a business, encrypted, and says where it must deliver. */
import { AppError, type TenantId } from "@ai-agents/contracts";
import { z } from "zod";
import { webhookPath } from "./http/webhooks.ts";
import type { Runtime } from "./runtime.ts";
import { encryptSecrets } from "./secrets.ts";

const name = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);
const secret = z.string().min(8).max(500);

export const connectionSchema = z.discriminatedUnion("channel", [
  z.object({
    channel: z.literal("whatsapp"),
    tenantId: name,
    agentId: name,
    phoneNumberId: z.string().regex(/^\d{1,32}$/),
    appSecret: secret,
    verifyToken: secret,
    accessToken: z.string().min(8).max(2000),
  }),
  z.object({
    channel: z.literal("telegram"),
    tenantId: name,
    agentId: name,
    botToken: secret,
    /** What Telegram accepts as `secret_token`. */
    secretToken: z.string().regex(/^[A-Za-z0-9_-]{8,256}$/),
  }),
]);

export type NewConnection = z.input<typeof connectionSchema>;

export async function connectChannel(runtime: Runtime, input: NewConnection): Promise<{ connectionId: string; path: string }> {
  const parsed = connectionSchema.safeParse(input);
  if (!parsed.success) throw new AppError("invalid_input", z.prettifyError(parsed.error));
  const { data } = parsed;
  const tenantId = data.tenantId as TenantId;
  const usual = `${data.channel}-${data.agentId}`;
  /** The number or the bot itself, which its keys do not change. */
  const place = data.channel === "whatsapp" ? data.phoneNumberId : (data.botToken.split(":")[0] ?? "");

  const [config, secrets]: Record<string, string>[] =
    data.channel === "whatsapp"
      ? [{ phoneNumberId: data.phoneNumberId }, { appSecret: data.appSecret, verifyToken: data.verifyToken, accessToken: data.accessToken }]
      : [{ botId: place }, { botToken: data.botToken, secretToken: data.secretToken }];

  const connectionId = await runtime.storage.forServer(tenantId, async ({ agents }, server) => {
    if ((await agents.get(data.agentId)) === null) throw new AppError("not_found", `The business has no agent "${data.agentId}"`);
    // The same one again only renews its keys. Another one is added: it must not leave the first without service.
    const known = await server.connections.get(usual);
    const current = known?.config.phoneNumberId ?? known?.config.botId;
    const id = current === undefined || current === place ? usual : `${usual}-${place}`;
    await server.connections.save({
      id,
      channel: data.channel,
      agentId: data.agentId,
      config: config ?? {},
      secrets: encryptSecrets(secrets ?? {}, runtime.serverSecret),
    });
    return id;
  });
  return { connectionId, path: webhookPath(data.channel, tenantId, connectionId) };
}
