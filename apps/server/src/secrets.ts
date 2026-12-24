/** Passwords, keys and tokens. Only hashes are stored, and the keys of the channels are encrypted. */
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { AppError, type TenantId } from "@ai-agents/contracts";
import { createSealer } from "@ai-agents/core";

/** A new secret of 24 random bytes, safe in an address. Injected, so tests know every one. */
export type TokenSource = () => string;
export const randomToken: TokenSource = () => randomBytes(24).toString("base64url");

export const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

export async function hashPassword(password: string, salt: string = randomToken()): Promise<string> {
  const hash = await derive(password, Buffer.from(salt), 32);
  return `${salt}.${hash.toString("base64url")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt = "", expected = ""] = stored.split(".");
  const hash = await derive(password, Buffer.from(salt), 32);
  const wanted = Buffer.from(expected, "base64url");
  return wanted.length === hash.length && timingSafeEqual(hash, wanted);
}

const channels = (serverSecret: string) => createSealer(serverSecret, "channel-secrets");

export const encryptSecrets = (values: Record<string, string>, serverSecret: string): string => channels(serverSecret).seal(values);

export function decryptSecrets(encrypted: string, serverSecret: string): Record<string, string> {
  try {
    return channels(serverSecret).open(encrypted);
  } catch (cause) {
    throw new AppError("internal", "The keys of a channel cannot be read: was the server secret changed?", { cause });
  }
}

/**
 * The credentials that carry their tenant: `wk.<tenant>.<id>` of a widget, `ak.<tenant>.<id>.<secret>` of an
 * integration and `<tenant>.<random>` of a session. The tenant in them proves nothing by itself: what is checked
 * is stored inside that tenant.
 */
export const withTenant = (tenantId: TenantId, ...parts: string[]): string => [Buffer.from(tenantId).toString("base64url"), ...parts].join(".");

export function splitTenant(credential: string, parts: number): { tenantId: TenantId; rest: string[] } | undefined {
  const [tenant, ...rest] = credential.split(".");
  if (tenant === undefined || rest.length !== parts) return undefined;
  const tenantId = Buffer.from(tenant, "base64url").toString("utf8");
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(tenantId) ? { tenantId: tenantId as TenantId, rest } : undefined;
}
