/*
 * The commands of the runbook, run as the person on duty runs them. They need a database that another process can
 * open, so this file only runs with DATABASE_URL.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { TenantId } from "@ai-agents/contracts";
import { createLogger, randomIds, systemClock } from "@ai-agents/core";
import { PostgresStorage } from "@ai-agents/storage";
import { openTestDatabase } from "@ai-agents/storage/testing";
import { describe, expect, it } from "vitest";

const admin = fileURLToPath(new URL("../src/admin.ts", import.meta.url));

describe("the commands of the administrator", () => {
  it("migrate, create a business, and list and retry a job that failed for good", async () => {
    const database = await openTestDatabase(process.env.DATABASE_URL, createLogger({ level: "error", sink: () => undefined }));
    try {
      const run = (command: string, env: Record<string, string> = {}) =>
        spawnSync(process.execPath, [admin, command], {
          env: { PATH: process.env.PATH, DATABASE_URL: database.url, SERVER_SECRET: "an-invented-secret-only-for-these-commands", LOG_LEVEL: "error", ...env },
          encoding: "utf8",
          timeout: 60_000,
        });
      const business = { BUSINESS_ID: "juniper-dental", BUSINESS_NAME: "Juniper Dental", BUSINESS_ABOUT: "A dental clinic on Alder Street.", OWNER_EMAIL: "owner@juniper-dental.test", SITE_URL: "https://juniper-dental.test" };
      expect(run("migrate").status).toBe(0);
      expect(run("create-business", business).stdout).toMatch(/Widget key: wk\..+\nPassword of the owner, shown only now: \S+/);
      expect(run("create-business", business).stdout).toContain("their password did not change");

      const tenantId = "juniper-dental" as TenantId;
      const storage = new PostgresStorage({ db: database.db, clock: systemClock, ids: randomIds, logger: createLogger({ level: "error" }), catalog: { tools: [] } });
      const { id } = await storage.forTenant(tenantId, (store) => store.jobs.enqueue({ type: "answer", payload: null }));
      await database.db.transaction((sql) => sql.query("update jobs set status = 'dead', attempt = 3, finished_at = now(), last_error = 'timeout: invented' where id = $1", [id]));

      expect(run("dead-jobs", { TENANT_ID: tenantId }).stdout).toContain(`${id}  answer`);
      expect(run("retry-job", { TENANT_ID: tenantId, JOB_ID: id }).stdout).toContain("queued again");
      expect(run("dead-jobs", { TENANT_ID: tenantId }).stdout).toContain("No job failed for good.");

      expect(run("new-password", { TENANT_ID: tenantId, EMAIL: "Owner@juniper-dental.test" }).stdout).toMatch(/New password, shown only now: \S{12,16}/);
      expect(run("new-password", { TENANT_ID: tenantId, EMAIL: "nobody@example.test" }).stderr).toContain("There is no such person in the team");

      // A business written wrong must not look like one with nothing to fix.
      const nobody = run("dead-jobs", { TENANT_ID: "juniper-dentl" });
      expect([nobody.status, nobody.stdout]).toEqual([1, ""]);
      expect(nobody.stderr).toContain("There is no business juniper-dentl");
      expect(run("retry-job", { JOB_ID: id }).stderr).toContain("TENANT_ID");

      const wrong = run("drop-everything");
      expect(wrong.status).toBe(1);
      expect(wrong.stderr).toContain("The command is one of");
    } finally {
      await database.close();
    }
  }, 120_000);
});
