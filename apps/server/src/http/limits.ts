/** Counted in the database, so they hold with any number of servers. */
import { AppError, type TenantId } from "@ai-agents/contracts";
import type { Runtime } from "../runtime.ts";
import { sha256 } from "../secrets.ts";
import type { AppContext } from "./routes.ts";

const WINDOW_MS = 60_000;
/** For what is counted before knowing which business is asked. No business can have this name in a credential. */
export const PLATFORM = "platform" as TenantId;

export async function isOverLimit(runtime: Runtime, tenantId: TenantId, key: string, perMinute: number): Promise<boolean> {
  // Only a hash is stored: the key can be an address or a phone number.
  const hits = await runtime.storage.forServer(tenantId, (_, server) => server.limits.hit(sha256(`${runtime.serverSecret} ${key}`), WINDOW_MS));
  return hits > perMinute;
}

export async function limit(runtime: Runtime, tenantId: TenantId, key: string, perMinute: number): Promise<void> {
  if (await isOverLimit(runtime, tenantId, key, perMinute)) throw new AppError("rate_limited", "Too many requests: wait a minute");
}

export function addressOf(runtime: Runtime, context: AppContext): string {
  // The last one is the one that our own proxy wrote: the ones before can be invented.
  const forwarded = runtime.settings.trustProxy ? context.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined;
  return forwarded ?? context.env?.incoming?.socket?.remoteAddress ?? "unknown";
}

export const limitAddress = (runtime: Runtime, context: AppContext, door: string, perMinute: number): Promise<void> =>
  limit(runtime, PLATFORM, `${door}:${addressOf(runtime, context)}`, perMinute);
