/*
 * A copy of the database, restored into an empty one, with the scripts of the guide. It needs a real Postgres
 * (DATABASE_URL) and its tools, `pg_dump` and `psql`.
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { boot, brightHome, createBusiness, readConfig, start } from "../src/index.ts";

const run = promisify(execFile);
const admin = process.env.DATABASE_URL;
const root = fileURLToPath(new URL("../../..", import.meta.url));

describe("a copy of the database", () => {
  const suffix = `${String(process.pid)}_restore`;
  const owner = `owner_${suffix}`;
  const names = [`before_${suffix}`, `after_${suffix}`] as const;

  const urlOf = (name: string, user?: string): string => {
    const url = new URL(admin ?? "");
    url.pathname = `/${name}`;
    if (user !== undefined) [url.username, url.password] = [user, "invented-password"];
    return url.href;
  };
  const query = async (url: string, statement: string): Promise<unknown[]> => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      return (await client.query(statement)).rows as unknown[];
    } finally {
      await client.end();
    }
  };
  /** A database as the guide asks for it: empty, of its own user, with the extension. */
  const createEmpty = async (name: string): Promise<void> => {
    await query(admin ?? "", `create database ${name} owner ${owner}`);
    await query(urlOf(name), "create extension vector");
  };

  it("is restored into an empty one, and the business goes on where it was", async () => {
    const folder = await mkdtemp(join(tmpdir(), "restore-"));
    const [before, after] = names;
    await query(admin ?? "", `create role ${owner} login createrole password 'invented-password'`);
    try {
      // In a new server of Postgres the program creates its roles. Here other tests made them already, so the
      // administrator gives them to this user, as the guide says.
      for (const role of ["ai_agents_app", "ai_agents_worker"]) {
        await query(admin ?? "", `do $$ begin create role ${role} nologin; exception when duplicate_object or unique_violation then null; end $$`);
        await query(admin ?? "", `grant ${role} to ${owner} with inherit false, set true`);
      }
      await createEmpty(before);
      const config = (name: string) => readConfig({ DATABASE_URL: urlOf(name, owner), SERVER_SECRET: "an-invented-secret-only-for-this-restore", PORT: "0", LOG_LEVEL: "error", SECURE_COOKIES: "false" });

      const first = await boot(config(before), brightHome);
      const created = await createBusiness(first.assembly, {
        id: "juniper-dental",
        name: "Juniper Dental",
        about: "A dental clinic on Alder Street that opens from Monday to Friday.",
        ownerEmail: "owner@juniper-dental.test",
        site: "https://juniper-dental.test",
      });
      await first.db.close();
      const keys = join(folder, "keys.json");
      await writeFile(keys, JSON.stringify(created));

      // The same walk that the automatic checks do against the containers.
      const use = async (name: string): Promise<string> => {
        // The panel and the widget are only built for the containers.
        const running = await start(config(name), { widget: "//", panel: new Map([["index.html", new TextEncoder().encode("Panel")]]) });
        try {
          return (await run(process.execPath, [join(root, "deploy/smoke.ts"), running.url ?? "", keys])).stdout;
        } finally {
          await running.stop();
        }
      };
      expect(await use(before)).toContain("OK: signed in, asked and was answered");

      // Two texts wait: one that was due when the copy was made, and one for much later.
      await query(urlOf(before), `insert into jobs (tenant_id, id, type, payload, run_at, max_attempts, created_at) select tenant_id, 'job_due', 'phone.send', '{}', now() - interval '1 minute', 5, now() from tenants limit 1`);
      await query(urlOf(before), `insert into jobs (tenant_id, id, type, payload, run_at, max_attempts, created_at) select tenant_id, 'job_later', 'phone.reminder', '{}', now() + interval '30 days', 5, now() from tenants limit 1`);

      const copy = join(folder, "copy.dump");
      await run(join(root, "deploy/backup.sh"), [copy], { env: { ...process.env, ADMIN_URL: urlOf(before) } });
      await createEmpty(after);
      const { stderr } = await run(join(root, "deploy/restore.sh"), [copy], { env: { ...process.env, ADMIN_URL: urlOf(after), OWNER: owner } });
      // What may have been sent after the copy is not sent again by itself.
      expect(stderr).toContain("1 messages were waiting in the copy");
      expect(await query(urlOf(after), "select id, status from jobs where id in ('job_due', 'job_later') order by id")).toEqual([{ id: "job_due", status: "dead" }, { id: "job_later", status: "queued" }]);

      expect(await use(after)).toContain("the 2 messages of before are there");
      // The isolation between businesses came back with the data: its own owner sees nothing without saying whose.
      expect(await query(urlOf(after, owner), "select count(*)::int as n from conversations")).toEqual([{ n: 0 }]);
      expect(await query(urlOf(after), "select count(*)::int as n from conversations")).toEqual([{ n: 1 }]);

      // Restoring over a database that already has the business fails, and changes nothing.
      await expect(run(join(root, "deploy/restore.sh"), [copy], { env: { ...process.env, ADMIN_URL: urlOf(after), OWNER: owner } })).rejects.toThrow(/already exists/);
      expect(await query(urlOf(after), "select count(*)::int as n from conversations")).toEqual([{ n: 1 }]);

      // A copy that could not be made leaves no file, neither whole nor half.
      await expect(run(join(root, "deploy/backup.sh"), [join(folder, "other", "no.dump")], { env: { ...process.env, ADMIN_URL: urlOf("nobody_made_this_one") } })).rejects.toThrow();
      expect(await readdir(join(folder, "other"))).toEqual([]);
    } finally {
      for (const name of names) await query(admin ?? "", `drop database if exists ${name} with (force)`);
      await query(admin ?? "", `drop role if exists ${owner}`);
      await rm(folder, { recursive: true, force: true });
    }
  }, 120_000);
});
