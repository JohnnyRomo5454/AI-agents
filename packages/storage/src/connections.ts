import type { Connection, ConnectionStore, Coordinator, PendingConnection, TenantId } from "@ai-agents/contracts";
import { iso, nowOf, plainText, withoutNulls, type Tenant } from "./tenant.ts";

type Run = <T>(tenantId: TenantId, work: (tenant: Tenant) => Promise<T>) => Promise<T>;

interface Row {
  provider: string;
  status: Connection["status"];
  secrets: string;
  account: string | null;
  expires_at: Date;
  problem: string | null;
  updated_at: Date;
}

const toConnection = ({ expires_at, updated_at, ...row }: Row): Connection => ({ ...withoutNulls(row), expiresAt: iso(expires_at), updatedAt: iso(updated_at) });
const COLUMNS = "provider, status, secrets, account, expires_at, problem, updated_at";

export function connectionStoreIn(run: Run): ConnectionStore {
  return {
    get: (tenantId, provider) =>
      run(tenantId, async (tenant) => {
        const { rows } = await tenant.query<Row>(`select ${COLUMNS} from connections where tenant_id = $1 and provider = $2`, provider);
        return rows[0] === undefined ? null : toConnection(rows[0]);
      }),
    list: (tenantId) =>
      run(tenantId, async (tenant) => (await tenant.query<Row>(`select ${COLUMNS} from connections where tenant_id = $1 order by provider`)).rows.map(toConnection)),
    save: (tenantId, { provider, status, secrets, account, expiresAt, problem, updatedAt }) =>
      run(tenantId, async (tenant) => {
        await tenant.query(
          `insert into connections (tenant_id, ${COLUMNS}) values ($1, $2, $3, $4, $5, $6::timestamptz, $7, $8::timestamptz)
           on conflict (tenant_id, provider) do update set status = excluded.status, secrets = excluded.secrets, account = excluded.account,
             expires_at = excluded.expires_at, problem = excluded.problem, updated_at = excluded.updated_at`,
          provider,
          status,
          secrets,
          account === undefined ? null : plainText(account),
          expiresAt,
          problem ?? null,
          updatedAt,
        );
      }),
    delete: (tenantId, provider) =>
      run(tenantId, async (tenant) => {
        await tenant.query("delete from connections where tenant_id = $1 and provider = $2", provider);
      }),
    addPending: (tenantId, id, { provider, verifier, expiresAt }) =>
      run(tenantId, async (tenant) => {
        // The ones that nobody finished do not pile up.
        await tenant.query("delete from pending_connections where tenant_id = $1 and expires_at < $2::timestamptz", nowOf(tenant));
        await tenant.query("insert into pending_connections (tenant_id, id, provider, verifier, expires_at) values ($1, $2, $3, $4, $5::timestamptz)", id, provider, verifier ?? null, expiresAt);
      }),
    takePending: (tenantId, id) =>
      run(tenantId, async (tenant): Promise<PendingConnection | null> => {
        const { rows } = await tenant.query<{ provider: string; verifier: string | null; expires_at: Date }>(
          "delete from pending_connections where tenant_id = $1 and id = $2 returning provider, verifier, expires_at",
          id,
        );
        const row = rows[0];
        return row === undefined ? null : { provider: row.provider, ...(row.verifier === null ? {} : { verifier: row.verifier }), expiresAt: iso(row.expires_at) };
      }),
  };
}

export function coordinatorIn(run: Run): Coordinator {
  return {
    // One statement: of two that ask at once, the database lets one write the row.
    take: (tenantId, name, holder, ttlMs) =>
      run(tenantId, async (tenant) => {
        const now = tenant.clock.now();
        const { count } = await tenant.query(
          `insert into holds (tenant_id, name, holder, until) values ($1, $2, $3, $4::timestamptz)
           on conflict (tenant_id, name) do update set holder = excluded.holder, until = excluded.until
             where holds.holder = excluded.holder or holds.until <= $5::timestamptz`,
          name,
          holder,
          iso(new Date(now.getTime() + ttlMs)),
          iso(now),
        );
        return count > 0;
      }),
    release: (tenantId, name, holder) =>
      run(tenantId, async (tenant) => {
        await tenant.query("delete from holds where tenant_id = $1 and name = $2 and holder = $3", name, holder);
      }),
    isDone: (tenantId, key) =>
      run(tenantId, async (tenant) => (await tenant.query("select 1 from done_keys where tenant_id = $1 and key = $2", key)).rows.length > 0),
    markDone: (tenantId, key) =>
      run(tenantId, async (tenant) => {
        await tenant.query("insert into done_keys (tenant_id, key, at) values ($1, $2, $3::timestamptz) on conflict (tenant_id, key) do nothing", key, nowOf(tenant));
      }),
  };
}
