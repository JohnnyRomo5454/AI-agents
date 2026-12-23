import { randomUUID } from "node:crypto";
import type { AgentBlueprint, Conversation, TenantId, TenantStore } from "@ai-agents/contracts";
import { ManualClock, createLogger, sequentialIds } from "@ai-agents/core";
import pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { PostgresStorage, migrate, openPglite, openPostgres, type Database } from "../src/index.ts";

/** The same tests run on PGlite, or on the server of DATABASE_URL: there, every file makes its own database. */
const serverUrl = process.env.DATABASE_URL;

export const logs: string[] = [];
export const logger = createLogger({ level: "debug", sink: (line) => logs.push(line), secrets: [] });

async function onServer(url: string, text: string): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query(text).finally(() => client.end());
}

export interface TestDatabase {
  db: Database;
  /** Only on a real server. */
  url?: string;
  close(): Promise<void>;
}

export async function openEmptyDatabase(): Promise<TestDatabase> {
  if (serverUrl === undefined || serverUrl === "") {
    const db = await openPglite();
    return { db, close: () => db.close() };
  }
  const name = `test_${randomUUID().replaceAll("-", "")}`;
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

export const TOOLS = ["find_slots", "book_visit"];

export const blueprint: Omit<AgentBlueprint, "version" | "tenantId"> = {
  id: "support",
  name: "Bright Home assistant",
  purpose: "Answers questions and books visits.",
  instructions: "Visits last two hours.",
  tone: "Friendly and short.",
  languages: ["en", "es"],
  tools: TOOLS,
  collections: [],
  limits: { maxSteps: 6, maxToolCalls: 10, maxCostUsd: 1, timeoutMs: 5000 },
  handoff: { maxUnanswered: 2, sensitiveTopics: ["legal"], message: { en: "A person will write.", es: "Una persona te escribirá." } },
  greeting: { en: "Hi, I am an AI assistant.", es: "Hola, soy un asistente de IA." },
};

export const START = "2026-01-05T12:00:00.000Z";

/** One database per file, and new tenants in every test: they never see each other. */
export function useStorage() {
  const clock = new ManualClock(START);
  const ids = sequentialIds();
  let database: TestDatabase | undefined;
  let storage: PostgresStorage | undefined;

  beforeAll(async () => {
    database = await openEmptyDatabase();
    await migrate(database.db);
    storage = newStorage();
  }, 60_000);
  afterAll(() => database?.close());

  const opened = (): TestDatabase => {
    if (database === undefined) throw new Error("The database is not open yet");
    return database;
  };
  const newStorage = (): PostgresStorage =>
    new PostgresStorage({
      db: opened().db,
      clock,
      ids,
      logger,
      catalog: { tools: TOOLS, collections: async () => ["prices"] },
    });

  return {
    clock,
    ids,
    get db() {
      return opened().db;
    },
    get url() {
      return opened().url;
    },
    get storage() {
      if (storage === undefined) throw new Error("The storage is not ready yet");
      return storage;
    },
    /** As the administrator of the database, who sees everything. */
    admin: <Row = Record<string, unknown>>(text: string, params: unknown[] = []) =>
      opened().db.transaction(async (sql) => (await sql.query<Row>(text, params)).rows),
    newTenant: async (settings: { dailyBudgetUsd?: number; retentionDays?: number | null } = {}): Promise<TenantId> => {
      const tenantId = ids("tenant") as TenantId;
      const target = storage ?? newStorage();
      await target.saveTenant(tenantId, { name: "Bright Home", dailyBudgetUsd: 1, retentionDays: null, ...settings });
      await target.forTenant(tenantId, (store) => store.agents.save(blueprint));
      return tenantId;
    },
  };
}

export const person = (channelUserId: string): Parameters<TenantStore["conversations"]["create"]>[0] => ({
  channel: "whatsapp",
  agentId: "support",
  agentVersion: 1,
  customer: { channelUserId, name: "Laura", phone: "555-0101" },
  language: "en",
  status: "ai",
});

export const talkTo = (storage: PostgresStorage, tenantId: TenantId, channelUserId = "555-0101"): Promise<Conversation> =>
  storage.forTenant(tenantId, (store) => store.conversations.create(person(channelUserId)));
