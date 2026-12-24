import type { Connection, ConnectionStore, PendingConnection, TenantId } from "@ai-agents/contracts";

export class MemoryConnectionStore implements ConnectionStore {
  readonly #connections = new Map<string, Connection>();
  readonly #pending = new Map<string, PendingConnection>();

  async get(tenantId: TenantId, provider: string): Promise<Connection | null> {
    return structuredClone(this.#connections.get(`${tenantId} ${provider}`) ?? null);
  }

  async list(tenantId: TenantId): Promise<Connection[]> {
    const own = [...this.#connections].filter(([key]) => key.startsWith(`${tenantId} `)).map(([, connection]) => connection);
    return structuredClone(own).sort((a, b) => a.provider.localeCompare(b.provider));
  }

  async save(tenantId: TenantId, connection: Connection): Promise<void> {
    this.#connections.set(`${tenantId} ${connection.provider}`, structuredClone(connection));
  }

  async delete(tenantId: TenantId, provider: string): Promise<void> {
    this.#connections.delete(`${tenantId} ${provider}`);
  }

  async addPending(tenantId: TenantId, id: string, pending: PendingConnection): Promise<void> {
    this.#pending.set(`${tenantId} ${id}`, structuredClone(pending));
  }

  async takePending(tenantId: TenantId, id: string): Promise<PendingConnection | null> {
    const key = `${tenantId} ${id}`;
    const pending = this.#pending.get(key) ?? null;
    this.#pending.delete(key);
    return pending;
  }
}
