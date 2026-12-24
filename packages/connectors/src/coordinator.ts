/*
 * What several processes of the server have to agree on when a system outside has no way to say it: who is doing
 * a thing right now, and what was already done. In memory for one process; the server keeps it in the database.
 */
import { AppError, type Clock, type TenantId } from "@ai-agents/contracts";

export interface Coordinator {
  /** True when `holder` has `name` from now on, for `ttlMs`, unless it releases it first. */
  take(tenantId: TenantId, name: string, holder: string, ttlMs: number): Promise<boolean>;
  /** Does nothing if somebody else has it by now. */
  release(tenantId: TenantId, name: string, holder: string): Promise<void>;
  isDone(tenantId: TenantId, key: string): Promise<boolean>;
  markDone(tenantId: TenantId, key: string): Promise<void>;
}

export interface LockOptions {
  /** A name for this run, different from any other one. */
  holder: string;
  clock: Clock;
  sleep: (ms: number) => Promise<void>;
  /** How long it is held if the process dies with it. */
  ttlMs?: number;
  /** How long to wait for somebody else. */
  waitMs?: number;
}

const POLL_MS = 100;

/** Runs `work` while nobody else runs anything with the same name. */
export async function withLock<T>(coordinator: Coordinator, tenantId: TenantId, name: string, work: () => Promise<T>, { holder, clock, sleep, ttlMs = 60_000, waitMs = 20_000 }: LockOptions): Promise<T> {
  const deadline = clock.now().getTime() + waitMs;
  while (!(await coordinator.take(tenantId, name, holder, ttlMs))) {
    if (clock.now().getTime() >= deadline) throw new AppError("unavailable", "Somebody else is still doing this: try again later");
    await sleep(POLL_MS);
  }
  try {
    return await work();
  } finally {
    await coordinator.release(tenantId, name, holder);
  }
}

export class MemoryCoordinator implements Coordinator {
  readonly #clock: Clock;
  readonly #held = new Map<string, { holder: string; until: number }>();
  readonly #done = new Set<string>();

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  async take(tenantId: TenantId, name: string, holder: string, ttlMs: number): Promise<boolean> {
    const key = `${tenantId} ${name}`;
    const now = this.#clock.now().getTime();
    const held = this.#held.get(key);
    if (held !== undefined && held.holder !== holder && held.until > now) return false;
    this.#held.set(key, { holder, until: now + ttlMs });
    return true;
  }

  async release(tenantId: TenantId, name: string, holder: string): Promise<void> {
    const key = `${tenantId} ${name}`;
    if (this.#held.get(key)?.holder === holder) this.#held.delete(key);
  }

  async isDone(tenantId: TenantId, key: string): Promise<boolean> {
    return this.#done.has(`${tenantId} ${key}`);
  }

  async markDone(tenantId: TenantId, key: string): Promise<void> {
    this.#done.add(`${tenantId} ${key}`);
  }
}
