/** `node apps/server/src/connect.ts`: reads the keys from variables, so they do not stay in the history of the shell. */
import { toAppError } from "@ai-agents/core";
import { boot } from "./boot.ts";
import { brightHome } from "./demo/bright-home.ts";
import { readConfig } from "./config.ts";
import { connectChannel, type NewConnection } from "./connect-channel.ts";

try {
  const config = readConfig();
  if (config.DATABASE_URL === undefined) throw new Error("DATABASE_URL is missing: without it there is nowhere to keep the connection");
  const { db, assembly } = await boot(config, brightHome);
  const { env } = process;
  try {
    const { path } = await connectChannel(assembly.runtime, {
      channel: env.CHANNEL,
      tenantId: env.TENANT_ID,
      agentId: env.AGENT_ID,
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
      appSecret: env.WHATSAPP_APP_SECRET,
      verifyToken: env.WHATSAPP_VERIFY_TOKEN,
      accessToken: env.WHATSAPP_ACCESS_TOKEN,
      botToken: env.TELEGRAM_BOT_TOKEN,
      secretToken: env.TELEGRAM_SECRET_TOKEN,
    } as NewConnection);
    console.log(`Saved. The webhook of the provider is https://YOUR-DOMAIN${path}`);
  } finally {
    await db.close();
  }
} catch (cause) {
  console.error(cause instanceof Error ? cause.message : toAppError(cause).message);
  process.exitCode = 1;
}
