import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { AppError } from "@ai-agents/contracts";
import { retry, toAppError } from "@ai-agents/core";
import type { Database } from "./database.ts";

export interface Migration {
  version: number;
  name: string;
  sql: string;
  checksum: string;
}

const FOLDER = join(import.meta.dirname, "..", "migrations");
const FILE = /^(\d{4})_[a-z0-9_]+\.sql$/;
/** Any number, as long as every process uses the same one. */
const LOCK = 4_711_903;

const wrong = (message: string): AppError => new AppError("invalid_input", `Migrations: ${message}`);

/** 0001_name.sql, 0002_name.sql... without gaps or repeated numbers. */
export async function readMigrations(folder = FOLDER): Promise<Migration[]> {
  const names = (await readdir(folder)).filter((name) => name.endsWith(".sql")).sort();
  return Promise.all(
    names.map(async (name, index) => {
      const version = Number(FILE.exec(name)?.[1]);
      if (version !== index + 1) throw wrong(`"${name}" should start with ${String(index + 1).padStart(4, "0")}_`);
      // Git can change the line endings on Windows, and that is not a change.
      const sql = (await readFile(join(folder, name), "utf8")).replaceAll("\r\n", "\n");
      return { version, name, sql, checksum: createHash("sha256").update(sql).digest("hex") };
    }),
  );
}

export interface MigrateOptions {
  /** The longest that a change waits for a table that others are using. Default 3 seconds. */
  lockTimeoutMs?: number;
  /** How many times it is tried. Default 20. */
  attempts?: number;
}

/**
 * Brings the database up to date, in one transaction: if anything fails, nothing was applied.
 * Processes that start at the same time wait for each other. Returns the names of the new ones.
 *
 * With traffic: changing a table waits for whoever is using it, and everybody who comes after waits behind the
 * change. So it gives up soon, lets them pass and tries again.
 */
export async function migrate(db: Database, folder?: string, { lockTimeoutMs = 3000, attempts = 20 }: MigrateOptions = {}): Promise<string[]> {
  const migrations = await readMigrations(folder);
  return retry(() => apply(db, migrations, lockTimeoutMs), {
    attempts,
    baseDelayMs: 200,
    maxDelayMs: 2000,
    shouldRetry: (error) => toAppError(error).message.includes("55P03"),
  });
}

function apply(db: Database, migrations: readonly Migration[], lockTimeoutMs: number): Promise<string[]> {
  return db.transaction(async (sql) => {
    await sql.query("select set_config('statement_timeout', '0', true)");
    await sql.query("select pg_advisory_xact_lock($1::bigint)", [LOCK]);
    // After it: waiting for another process that is migrating is not waiting for a table.
    await sql.query("select set_config('lock_timeout', $1, true)", [String(lockTimeoutMs)]);
    await sql.script(
      `create table if not exists schema_migrations (
         version integer primary key, name text not null, checksum text not null, applied_at timestamptz not null default now()
       )`,
    );
    const { rows: applied } = await sql.query<{ version: number; name: string; checksum: string }>(
      "select version, name, checksum from schema_migrations order by version",
    );
    for (const { version, name, checksum } of applied) {
      const known = migrations[version - 1];
      // A newer version of the program already ran here. During a deploy both live together.
      if (known === undefined) continue;
      if (known.checksum !== checksum) throw wrong(`${name} changed after it was applied. Write a new one instead`);
    }

    const pending = migrations.slice(applied.length);
    for (const { version, name, sql: text, checksum } of pending) {
      await sql.script(text);
      await sql.query("insert into schema_migrations (version, name, checksum) values ($1::int, $2, $3)", [version, name, checksum]);
    }
    return pending.map(({ name }) => name);
  });
}
