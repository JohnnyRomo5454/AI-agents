/** Who of the business is asking: a person with a session of the panel, or an integration with an API key. */
import { AppError, type TenantId } from "@ai-agents/contracts";
import { constantTimeEqual } from "@ai-agents/core";
import type { Role } from "@ai-agents/storage";
import { getCookie } from "hono/cookie";
import type { Runtime } from "../runtime.ts";
import { sha256, splitTenant, withTenant } from "../secrets.ts";
import type { AppContext } from "./routes.ts";

export const PERMISSIONS = ["read", "write", "approve", "admin"] as const;
export type Permission = (typeof PERMISSIONS)[number];

const BY_ROLE: Record<Role, readonly Permission[]> = { owner: PERMISSIONS, agent: ["read", "write", "approve"], viewer: ["read"] };

export interface Principal {
  tenantId: TenantId;
  /** Who, for the record. */
  actor: string;
  role?: Role;
  csrfToken?: string;
  permissions: ReadonlySet<Permission>;
}

export const SESSION_COOKIE = "session";

export const apiKeyFor = (tenantId: TenantId, id: string, secret: string): string => `ak.${withTenant(tenantId, id, secret)}`;

export async function fromApiKey(runtime: Runtime, credential: string): Promise<Principal> {
  const wrong = new AppError("unauthorized", "The API key is not valid");
  const parsed = credential.startsWith("ak.") ? splitTenant(credential.slice(3), 2) : undefined;
  if (parsed === undefined) throw wrong;
  const [id = "", secret = ""] = parsed.rest;
  const key = await runtime.storage.forServer(parsed.tenantId, (_, server) => server.apiKeys.get(id));
  if (key === null || key.revokedAt !== undefined || !constantTimeEqual(sha256(secret), key.keyHash)) throw wrong;
  const permissions = new Set(PERMISSIONS.filter((permission) => permission !== "admin" && key.scopes.includes(permission)));
  return { tenantId: parsed.tenantId, actor: `key:${key.id}`, permissions };
}

async function fromSession(runtime: Runtime, token: string): Promise<Principal> {
  const wrong = new AppError("unauthorized", "The session ended: log in again");
  const parsed = splitTenant(token, 1);
  if (parsed === undefined) throw wrong;
  const session = await runtime.storage.forServer(parsed.tenantId, (_, server) => server.sessions.get(sha256(token)));
  if (session === null) throw wrong;
  const { user, csrfToken } = session;
  return { tenantId: parsed.tenantId, actor: `user:${user.id}`, role: user.role, csrfToken, permissions: new Set(BY_ROLE[user.role]) };
}

/** The tenant comes from the credential, never from anything else that the client sends. */
export async function authorize(runtime: Runtime, context: AppContext, needed: Permission): Promise<Principal> {
  const bearer = /^Bearer (\S+)$/.exec(context.req.header("authorization") ?? "")?.[1];
  let principal: Principal;
  if (bearer !== undefined) principal = await fromApiKey(runtime, bearer);
  else {
    const token = getCookie(context, SESSION_COOKIE);
    if (token === undefined) throw new AppError("unauthorized", "Log in first, or send an API key");
    principal = await fromSession(runtime, token);
    // A browser sends the cookie by itself, also for a form of another site. That site cannot know this token.
    const isWrite = !["GET", "HEAD"].includes(context.req.method);
    if (isWrite && !constantTimeEqual(context.req.header("x-csrf-token") ?? "", principal.csrfToken ?? "")) {
      throw new AppError("forbidden", "The CSRF token is missing or wrong");
    }
  }
  if (!principal.permissions.has(needed)) throw new AppError("forbidden", `This needs the permission "${needed}"`);
  return principal;
}
