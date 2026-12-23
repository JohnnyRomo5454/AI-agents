/** Passwords, keys and tokens. Only hashes are stored, and the keys of the channels are encrypted. */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { AppError, type TenantId } from "@ai-agents/contracts";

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

const keyFrom = (secret: string): Buffer => Buffer.from(hkdfSync("sha256", secret, "ai-agents", "channel-secrets", 32));

export function encryptSecrets(values: Record<string, string>, serverSecret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(serverSecret), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(values), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".");
}

export function decryptSecrets(encrypted: string, serverSecret: string): Record<string, string> {
  try {
    const [iv, tag, body] = encrypted.split(".").map((part) => Buffer.from(part, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", keyFrom(serverSecret), iv ?? Buffer.alloc(0), { authTagLength: 16 });
    decipher.setAuthTag(tag ?? Buffer.alloc(0));
    return JSON.parse(Buffer.concat([decipher.update(body ?? Buffer.alloc(0)), decipher.final()]).toString("utf8")) as Record<string, string>;
  } catch {
    throw new AppError("internal", "The keys of a channel cannot be read: was the server secret changed?");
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
