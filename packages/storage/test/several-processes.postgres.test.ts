import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import type { TenantId } from "@ai-agents/contracts";
import { Alerts, MockAlertChannel, randomIds, sleep, systemClock } from "@ai-agents/core";
import pg from "pg";
import { beforeEach, describe, expect, it } from "vitest";
import { PostgresJobWorker, PostgresStorage, migrate, openPostgres } from "../src/index.ts";
import { TOOLS, blueprint, logger, talkTo, useStorage } from "./helpers.ts";

/** What needs several connections at the same time. PGlite has one, so this file only runs with DATABASE_URL. */
const t = useStorage();

beforeEach(async () => void (await t.admin("delete from jobs")));

const urlOf = (): string => {
  if (t.url === undefined) throw new Error("This test needs DATABASE_URL");
  return t.url;
};

async function until(condition: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 2000; tries++) {
    if (await condition()) return;
    await sleep(5);
  }
  throw new Error("It never happened");
}

const isAny = async (condition: string): Promise<boolean> => (await t.admin(`select 1 from jobs where ${condition} limit 1`)).length > 0;

describe("several processes", () => {
  it("one is killed halfway, and another one ends its job", async () => {
    const tenantId = await t.newTenant();
    await t.storage.forTenant(tenantId, (store) => store.jobs.enqueue({ type: "answer", payload: null, concurrencyKey: "c" }));
    const child = spawn(process.execPath, [join(import.meta.dirname, "stuck-worker.ts"), urlOf()], { stdio: ["ignore", "pipe", "inherit"] });
    const [output] = (await once(child.stdout, "data")) as [Buffer];
    expect(output.toString()).toContain("working");
    expect(await isAny("status = 'running'")).toBe(true);
    child.kill("SIGKILL");
    await once(child, "exit");

    const worker = new PostgresJobWorker({ storage: t.storage, clock: systemClock, logger, alerts: new Alerts({ channels: [] }), pollMs: 20 });
    const attempts: number[] = [];
    worker.on("answer", async ({ attempt }) => void attempts.push(attempt));
    worker.start();
    await until(() => isAny("status = 'done'"));
    await worker.stop();
    expect(attempts).toEqual([2]);
  }, 20_000);

  it("eight workers with their own connections run every job once and every line in order", async () => {
    const tenants = [await t.newTenant(), await t.newTenant(), await t.newTenant()];
    const LINES = 5;
    const PER_LINE = 12;
    for (let index = 0; index < PER_LINE; index++) {
      for (const tenantId of tenants) {
        await t.storage.forTenant(tenantId, async (store) => {
          for (let line = 0; line < LINES; line++) await store.jobs.enqueue({ type: "answer", payload: index, concurrencyKey: `line-${line}` });
        });
      }
    }
    const seen = new Map<string, number[]>();
    const busy = new Set<string>();
    const alerts = new MockAlertChannel();
    const databases = await Promise.all(Array.from({ length: 8 }, () => openPostgres({ url: urlOf(), logger, max: 3 })));
    const workers = databases.map((db) => {
      const storage = new PostgresStorage({ db, clock: systemClock, ids: randomIds, logger, catalog: { tools: TOOLS } });
      const worker = new PostgresJobWorker({ storage, clock: systemClock, logger, alerts: new Alerts({ channels: [alerts] }), pollMs: 2, concurrency: 4 });
      worker.on("answer", async ({ tenantId, concurrencyKey, payload }) => {
        const line = `${tenantId} ${concurrencyKey}`;
        if (busy.has(line)) throw new Error("Two of the same line at the same time");
        busy.add(line);
        await sleep(1);
        seen.set(line, [...(seen.get(line) ?? []), payload as number]);
        busy.delete(line);
      });
      worker.start();
      return worker;
    });
    await until(async () => !(await isAny("status in ('queued', 'running')")));
    await Promise.all(workers.map((worker) => worker.stop()));
    await Promise.all(databases.map((db) => db.close()));

    expect(seen.size).toBe(tenants.length * LINES);
    for (const [line, order] of seen) expect(order, line).toEqual(Array.from({ length: PER_LINE }, (_, index) => index));
    expect(await isAny("attempt <> 1 or status <> 'done'")).toBe(false);
    expect(alerts.sent).toEqual([]);
  }, 30_000);

  it("a job saved late does not run next to one of its line that already started", async () => {
    const tenantId = await t.newTenant();
    const [saved, commit] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const enqueue = (payload: string) => t.storage.forTenant(tenantId, (store) => store.jobs.enqueue({ type: "answer", payload, concurrencyKey: "c" }));
    const slow = t.storage.forTenant(tenantId, async (store) => {
      await store.jobs.enqueue({ type: "answer", payload: "slow", concurrencyKey: "c" });
      saved.resolve();
      await commit.promise;
    });
    await saved.promise;
    await enqueue("fast");
    const claim = () =>
      t.storage.forWorker(async (sql) => {
        const later = new Date(t.clock.now().getTime() + 60_000).toISOString();
        const { rows } = await sql.query<{ payload: string }>("select payload from claim_job('{answer}', $1::timestamptz, $2::timestamptz)", [t.clock.now().toISOString(), later]);
        return rows.map(({ payload }) => payload);
      });
    expect(await claim()).toEqual(["fast"]);
    commit.resolve();
    await slow;
    expect(await claim()).toEqual([]);
    // Neither the code nor a mistake in it can do it.
    await expect(t.admin("update jobs set status = 'running', lease_until = now()")).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("a database whose owner is not an administrator, as in most hosted ones", () => {
  it("can be migrated and used, and its owner sees nothing without a tenant", async () => {
    const name = `owner_${randomIds("x").replaceAll(/\W/g, "_")}`;
    const url = new URL(urlOf());
    const admin = async (text: string, database = url.href): Promise<void> => {
      const client = new pg.Client({ connectionString: database });
      await client.connect();
      await client.query(text).finally(() => client.end());
    };
    // In a real server the two roles do not exist before, and the owner creates them. Here other databases have
    // them already, so somebody has to grant them.
    await admin(`create role ${name} login password 'demo' createrole; grant ai_agents_app, ai_agents_worker to ${name} with admin true, inherit false`);
    await admin(`create database ${name} owner ${name}`);
    const own = new URL(url.href);
    own.pathname = `/${name}`;
    own.username = name;
    own.password = "demo";
    const db = await openPostgres({ url: own.href, logger });
    try {
      await expect(migrate(db)).rejects.toThrow('permission denied to create extension "vector"');
      await admin("create extension vector", Object.assign(new URL(url.href), { pathname: `/${name}` }).href);
      expect((await migrate(db)).length).toBeGreaterThan(0);
      const storage = new PostgresStorage({ db, clock: systemClock, ids: randomIds, logger, catalog: { tools: TOOLS } });
      const tenantId = "bright-home" as TenantId;
      await storage.saveTenant(tenantId, { name: "Bright Home", dailyBudgetUsd: 1, retentionDays: null });
      await storage.forTenant(tenantId, (store) => store.agents.save(blueprint));
      const { id } = await talkTo(storage, tenantId);
      await storage.forTenant(tenantId, (store) => store.jobs.enqueue({ type: "answer", payload: null, conversationId: id }));
      const worker = new PostgresJobWorker({ storage, clock: systemClock, logger, alerts: new Alerts({ channels: [] }) });
      worker.on("answer", async () => undefined);
      expect(await worker.runDue()).toBe(1);

      for (const table of ["tenants", "conversations", "jobs"]) {
        expect((await db.transaction((sql) => sql.query(`select * from ${table}`))).rows).toEqual([]);
      }
      expect(await storage.forTenant(tenantId, (store) => store.privacy.eraseCustomer("whatsapp", "555-0101"))).toMatchObject({ conversations: 1, jobs: 1 });
    } finally {
      await db.close();
      await admin(`drop database ${name}`);
      await admin(`drop role ${name}`);
    }
  });
});

describe("a connection", () => {
  it("that is lost halfway undoes the work, says so, and does not spoil the next one", async () => {
    const tenantId = await t.newTenant();
    const db = await openPostgres({ url: urlOf(), logger, max: 1 });
    const cut = db.transaction(async (sql) => {
      await sql.query("update tenants set name = 'changed' where tenant_id = $1", [tenantId]);
      const { rows } = await sql.query<{ pid: number }>("select pg_backend_pid() as pid");
      await t.admin("select pg_terminate_backend($1::int)", [rows[0]?.pid]);
      await sleep(50);
      await sql.query("select 1");
    });
    await expect(cut).rejects.toMatchObject({ code: "unavailable", retryable: true });
    const { rows } = await db.transaction((sql) => sql.query("select name from tenants where tenant_id = $1", [tenantId]));
    expect(rows).toEqual([{ name: "Bright Home" }]);
    await db.close();
  });

  it("keeps nothing of the tenant that used it before", async () => {
    const tenantId = await t.newTenant();
    const db = await openPostgres({ url: urlOf(), logger, max: 1 });
    const storage = new PostgresStorage({ db, clock: t.clock, ids: t.ids, logger, catalog: { tools: TOOLS } });
    const who = () => db.transaction((sql) => sql.query("select current_user::text as role, coalesce(current_setting('app.tenant_id', true), '') as tenant"));
    const before = (await who()).rows;
    await storage.getTenant(tenantId);
    await storage.forTenant(tenantId, async () => Promise.reject(new Error("failed"))).catch(() => undefined);
    expect((await who()).rows).toEqual(before);
    await db.close();
  });

  it("does not wait forever for a query, nor for a server that is not there", async () => {
    const db = await openPostgres({ url: urlOf(), logger, statementTimeoutMs: 50 });
    await expect(db.transaction((sql) => sql.query("select pg_sleep(5)"))).rejects.toMatchObject({ code: "timeout" });
    await db.close();
    const nowhere = await openPostgres({ url: "postgres://nobody:secret-password@127.0.0.1:1/none", logger });
    const error: unknown = await nowhere.transaction(async () => 1).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: "unavailable" });
    expect(String(error)).not.toContain("secret-password");
    await nowhere.close();
  });
});
