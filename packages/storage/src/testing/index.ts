import pg from "pg";
import type { Logger } from "@ai-agents/core";
import { migrate, openPglite, openPostgres, type Database } from "../index.ts";

/** Public entry "@ai-agents/storage/testing": a database for the tests of the packages that need one. */

export interface TestDatabase {
  db: Database;
  /** Only on a real server. */
  url?: string;
  close(): Promise<void>;
}

async function onServer(url: string, text: string): Promise<Record<string, string>[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client.query<Record<string, string>>(text).then(({ rows }) => rows).finally(() => client.end());
}

/** On the server of `serverUrl`, a new database that `close` deletes. Without it, PGlite in memory. */
export async function openEmptyDatabase(serverUrl: string | undefined, logger: Logger): Promise<TestDatabase> {
  if (serverUrl === undefined || serverUrl === "") {
    const db = await openPglite();
    return { db, close: () => db.close() };
  }
  const [row] = await onServer(serverUrl, "select 'test_' || replace(gen_random_uuid()::text, '-', '') as name");
  const name = row?.name ?? "";
  await onServer(serverUrl, `create database ${name}`);
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  const db = await openPostgres({ url: url.href, logger });
  return {
    db,
    url: url.href,
    close: async () => {
      await db.close();
      await onServer(serverUrl, `drop database ${name}`);
    },
  };
}

export async function openTestDatabase(serverUrl: string | undefined, logger: Logger): Promise<TestDatabase> {
  const database = await openEmptyDatabase(serverUrl, logger);
  await migrate(database.db);
  return database;
}
