/*
 * An installation is updated while customers write. It needs several connections at once, so this file only runs
 * with DATABASE_URL.
 */
import { copyFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantId } from "@ai-agents/contracts";
import { randomIds, sleep, systemClock } from "@ai-agents/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresStorage, migrate, openPostgres } from "../src/index.ts";
import { openEmptyDatabase } from "../src/testing/index.ts";
import { TOOLS, logger } from "./helpers.ts";

const MIGRATIONS = join(import.meta.dirname, "..", "migrations");
/** A later version of the program, that changes a table that every message uses. */
const NEXT = "alter table jobs add column note text;\n";

let folder: string;
let database: Awaited<ReturnType<typeof openEmptyDatabase>>;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "migrations-"));
  database = await openEmptyDatabase(process.env.DATABASE_URL, logger);
});
afterAll(async () => {
  await database.close();
  await rm(folder, { recursive: true, force: true });
});

describe("updating with traffic", () => {
  it("applies the new version without stopping anybody for long, and nothing is lost", async () => {
    const url = database.url ?? "";
    const names = (await readdir(MIGRATIONS)).sort();
    for (const name of names) await copyFile(join(MIGRATIONS, name), join(folder, name));
    await migrate(database.db, folder);
    await writeFile(join(folder, `${String(names.length + 1).padStart(4, "0")}_note.sql`), NEXT);

    const storage = new PostgresStorage({ db: database.db, clock: systemClock, ids: randomIds, logger, catalog: { tools: TOOLS } });
    const tenantId = "bright-home" as TenantId;
    await storage.saveTenant(tenantId, { name: "Bright Home", dailyBudgetUsd: 5, retentionDays: 90 });

    // Somebody reads for a while: a report, or a slow request.
    const slow = new pg.Client({ connectionString: url });
    await slow.connect();
    await slow.query("begin");
    await slow.query("select count(*) from jobs");
    const release = sleep(2500).then(() => slow.query("commit"));

    // Customers keep writing meanwhile.
    let isOn = true;
    let saved = 0;
    let slowest = 0;
    const traffic = (async () => {
      while (isOn) {
        const from = performance.now();
        await storage.forTenant(tenantId, (store) => store.jobs.enqueue({ type: "answer", payload: null }));
        slowest = Math.max(slowest, performance.now() - from);
        saved++;
        await sleep(20);
      }
    })();

    const updater = await openPostgres({ url, logger, max: 1 });
    try {
      const applied = await migrate(updater, folder, { lockTimeoutMs: 300 });
      expect(applied).toHaveLength(1);
    } finally {
      isOn = false;
      await Promise.all([traffic, release]);
      await slow.end();
      await updater.close();
    }
    // Without giving up, the change would wait the 2.5 seconds, and every message behind it.
    expect(slowest).toBeLessThan(1500);
    expect(saved).toBeGreaterThan(20);
    const rows = await database.db.transaction((sql) => sql.query<{ n: number }>("select count(*)::int as n from jobs where note is null"));
    expect(rows.rows[0]?.n).toBe(saved);
  }, 60_000);
});
