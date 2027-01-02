/** `node apps/server/src/renew.ts`: another token for a number of WhatsApp that is already connected. The token comes by the standard input, so it stays nowhere. */
import { toAppError } from "@ai-agents/core";
import { boot } from "./boot.ts";
import { readConfig } from "./config.ts";
import { renewWhatsApp } from "./connect-channel.ts";
import { brightHome } from "./demo/bright-home.ts";

try {
  const { TENANT_ID: tenantId = "", CONNECTION_ID: connectionId = "whatsapp-chat", WHATSAPP_CALLS: calls } = process.env;
  const config = readConfig();
  if (config.DATABASE_URL === undefined) throw new Error("DATABASE_URL is missing: without it there is no connection to renew");
  const pieces: string[] = [];
  for await (const piece of process.stdin.setEncoding("utf8")) pieces.push(String(piece));
  const accessToken = pieces.join("").trim();
  if (accessToken.length < 20 || /\s/.test(accessToken)) throw new Error("That is not a token. Nothing was changed");
  const { db, assembly } = await boot(config, brightHome);
  try {
    await renewWhatsApp(assembly.runtime, { tenantId, connectionId, accessToken, calls: calls === "on" });
    console.log(calls === "on" ? "It works. Saved, and customers can call this number." : "It works. Saved.");
  } finally {
    await db.close();
  }
} catch (cause) {
  console.error(cause instanceof Error ? cause.message : toAppError(cause).message);
  process.exitCode = 1;
}
