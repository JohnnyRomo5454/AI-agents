import type { TenantId, Timestamp } from "./common.ts";

/** What keeps the connections of a business with systems outside, and lets several processes share them. */

export interface Connection {
  provider: string;
  /** "expired": the access stopped working, and a person has to connect it again. */
  status: "active" | "expired";
  /** The tokens, encrypted with a key that the store does not have. */
  secrets: string;
  /** What the other system calls this business, such as the company of an accounting system. */
  account?: string;
  /** When the access token stops working. */
  expiresAt: Timestamp;
  /** Why it expired, in words that the business can read. */
  problem?: string;
  updatedAt: Timestamp;
}

/** A connection that somebody started and the provider has not answered yet. */
export interface PendingConnection {
  provider: string;
  /** Encrypted like the tokens: the secret half of PKCE. */
  verifier?: string;
  expiresAt: Timestamp;
}

export interface ConnectionStore {
  get(tenantId: TenantId, provider: string): Promise<Connection | null>;
  /** By provider. */
  list(tenantId: TenantId): Promise<Connection[]>;
  save(tenantId: TenantId, connection: Connection): Promise<void>;
  delete(tenantId: TenantId, provider: string): Promise<void>;
  /** `id` is a hash of the state that goes to the provider and comes back. */
  addPending(tenantId: TenantId, id: string, pending: PendingConnection): Promise<void>;
  /** Gives it once: the second time it is not there. */
  takePending(tenantId: TenantId, id: string): Promise<PendingConnection | null>;
}

/**
 * What several processes of the server have to agree on when a system outside has no way to say it: who is doing
 * a thing right now, and what was already done.
 */
export interface Coordinator {
  /** True when `holder` has `name` from now on, for `ttlMs`, unless it releases it first. */
  take(tenantId: TenantId, name: string, holder: string, ttlMs: number): Promise<boolean>;
  /** Does nothing if somebody else has it by now. */
  release(tenantId: TenantId, name: string, holder: string): Promise<void>;
  isDone(tenantId: TenantId, key: string): Promise<boolean>;
  markDone(tenantId: TenantId, key: string): Promise<void>;
}
