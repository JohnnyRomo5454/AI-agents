import { mkdtemp, rm, writeFile, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrate, openPglite, readMigrations, type Database } from "../src/index.ts";
import { openEmptyDatabase, type TestDatabase } from "./helpers.ts";

let database: TestDatabase | undefined;
let db: Database;
let folder: string;

beforeAll(async () => {
  database = await openEmptyDatabase();
  db = database.db;
}, 60_000);
afterAll(() => database?.close());

beforeEach(async () => {
  await db.transaction((sql) => sql.script("drop schema public cascade; create schema public;"));
  folder = await mkdtemp(join(tmpdir(), "migrations-"));
  return () => rm(folder, { recursive: true });
});

const write = (files: Record<string, string>) =>
  Promise.all(Object.entries(files).map(([name, text]) => writeFile(join(folder, name), text)));

const tables = async (): Promise<string[]> => {
  const { rows } = await db.transaction((sql) =>
    sql.query<{ name: string }>("select tablename as name from pg_tables where schemaname = 'public' order by 1"),
  );
  return rows.map(({ name }) => name);
};

describe("migrations", () => {
  it("run once and in order", async () => {
    await write({ "0001_a.sql": "create table a (id int);", "0002_b.sql": "alter table a add b int; create table b (id int);" });
    expect(await migrate(db, folder)).toEqual(["0001_a.sql", "0002_b.sql"]);
    expect(await migrate(db, folder)).toEqual([]);
    await write({ "0003_c.sql": "create table c (id int);" });
    expect(await migrate(db, folder)).toEqual(["0003_c.sql"]);
    expect(await tables()).toEqual(["a", "b", "c", "schema_migrations"]);
  });

  it("leave nothing when one fails halfway, and work once it is corrected", async () => {
    await write({ "0001_a.sql": "create table a (id int);", "0002_b.sql": "create table b (id int); insert into a values (1); select no_such_column from a;" });
    await expect(migrate(db, folder)).rejects.toMatchObject({ message: expect.stringContaining("no_such_column") as string });
    expect(await tables()).toEqual([]);
    await write({ "0002_b.sql": "create table b (id int);" });
    expect(await migrate(db, folder)).toHaveLength(2);
  });

  it("run once when several processes start at the same time", async () => {
    await write({ "0001_a.sql": "create table a (id int); insert into a values (1);" });
    const all = await Promise.all(Array.from({ length: 5 }, () => migrate(db, folder)));
    expect(all.flat()).toEqual(["0001_a.sql"]);
    expect((await db.transaction((sql) => sql.query("select * from a"))).rows).toHaveLength(1);
  });

  it("never change after they were applied, except for the line endings of Windows", async () => {
    await write({ "0001_a.sql": "create table a (id int);\n-- end\n" });
    await migrate(db, folder);
    await write({ "0001_a.sql": "create table a (id int);\r\n-- end\r\n" });
    expect(await migrate(db, folder)).toEqual([]);
    await write({ "0001_a.sql": "create table a (id bigint);\n" });
    await expect(migrate(db, folder)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("0001_a.sql changed") as string });
  });

  it("let an older program start while the new one is being deployed", async () => {
    await write({ "0001_a.sql": "create table a (id int);", "0002_b.sql": "create table b (id int);" });
    await migrate(db, folder);
    await rm(join(folder, "0002_b.sql"));
    expect(await migrate(db, folder)).toEqual([]);
  });

  it.each([["0002_b.sql"], ["0001_a.sql", "0003_c.sql"], ["0001_a.sql", "0001_b.sql"], ["1_a.sql"]])("need numbers without gaps: %s %s", async (...names) => {
    await write(Object.fromEntries(names.filter(Boolean).map((name) => [name, "select 1;"])));
    await expect(migrate(db, folder)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("of this repository can be applied to a server that already has the roles", async () => {
    const names = (await readMigrations()).map(({ name }) => name);
    expect(await migrate(db)).toEqual(names);
    await db.transaction((sql) => sql.script("drop schema public cascade; create schema public;"));
    await cp(join(import.meta.dirname, "..", "migrations"), folder, { recursive: true });
    expect(await migrate(db, folder)).toEqual(names);
  });
});

describe("PGlite in a folder", () => {
  it("keeps the data when it is opened again", async () => {
    const data = join(folder, "data");
    const first = await openPglite(data);
    expect((await migrate(first)).length).toBeGreaterThan(0);
    await first.transaction((sql) => sql.script("create table a (id int); insert into a values (7);"));
    await first.close();
    const second = await openPglite(data);
    expect(await migrate(second)).toEqual([]);
    expect((await second.transaction((sql) => sql.query("select id from a"))).rows).toEqual([{ id: 7 }]);
    await second.close();
  }, 30_000);
});

describe("a transaction", () => {
  beforeEach(() => db.transaction((sql) => sql.script("create table a (id int primary key check (id < 100), name text);")));
  const ids = async () => (await db.transaction((sql) => sql.query<{ id: number }>("select id from a order by id"))).rows.map(({ id }) => id);

  it("saves everything or nothing", async () => {
    await db.transaction((sql) => sql.query("insert into a values (1)"));
    const failed = db.transaction(async (sql) => {
      await sql.query("insert into a values (2)");
      throw new Error("changed my mind");
    });
    await expect(failed).rejects.toThrow("changed my mind");
    expect(await ids()).toEqual([1]);
  });

  it("does not say that it saved when a query failed and somebody hid it", async () => {
    const hidden = db.transaction(async (sql) => {
      await sql.query("insert into a values (1)");
      await sql.query("insert into a values (1)").catch(() => undefined);
      return "saved";
    });
    await expect(hidden).rejects.toMatchObject({ code: "conflict" });
    expect(await ids()).toEqual([]);
  });

  it("waits for the queries that nobody awaited", async () => {
    await db.transaction(async (sql) => {
      void sql.query("insert into a values (1)");
      void sql.query("insert into a values (2)");
    });
    expect(await ids()).toEqual([1, 2]);
  });

  it.each([
    ["insert into a values (1, 'Laura Gomez'), (1, 'Laura Gomez')", "conflict"],
    ["insert into a values (500, 'Laura Gomez')", "invalid_input"],
    ["insert into a values (null, 'Laura Gomez')", "invalid_input"],
    ["select 'Laura Gomez'::int", "invalid_input"],
    ["select * from no_such_table where 'Laura Gomez' = ''", "internal"],
  ])("explains %s without the values", async (text, code) => {
    const error: unknown = await db.transaction((sql) => sql.query(text)).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ name: "AppError", code });
    expect(JSON.stringify([String(error), (error as Error).cause ?? null])).not.toContain("Laura");
  });
});
