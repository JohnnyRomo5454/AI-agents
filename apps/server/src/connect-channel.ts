/** Saves the keys of a WhatsApp number or a Telegram bot of a business, encrypted, and says where it must deliver. */
import { WhatsAppChannel } from "@ai-agents/channels";
import { AppError, type TenantId } from "@ai-agents/contracts";
import { z } from "zod";
import { webhookPath } from "./http/webhooks.ts";
import { connectionChannel, type Runtime } from "./runtime.ts";
import { decryptSecrets, encryptSecrets } from "./secrets.ts";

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

/** Another token for a number that is already connected. It takes the place of the old one only when it works. */
export async function renewWhatsApp(runtime: Runtime, { tenantId, connectionId, accessToken, calls }: { tenantId: string; connectionId: string; accessToken: string; calls: boolean }): Promise<void> {
  const inTenant = <T>(work: Parameters<typeof runtime.storage.forServer<T>>[1]): Promise<T> => runtime.storage.forServer(tenantId as TenantId, work);
  const connection = await inTenant((_, server) => server.connections.get(connectionId));
  if (connection?.channel !== "whatsapp") throw new AppError("not_found", `The business has no number of WhatsApp called "${connectionId}"`);
  const secrets = encryptSecrets({ ...decryptSecrets(connection.secrets, runtime.serverSecret), accessToken }, runtime.serverSecret);
  const channel = connectionChannel(runtime, { ...connection, secrets });
  if (!(channel instanceof WhatsAppChannel)) throw new AppError("internal", "It is not a number of WhatsApp");
  await channel.check();
  await inTenant((_, server) => server.connections.save({ ...connection, secrets }));
  if (calls) await channel.allowCalls();
}
