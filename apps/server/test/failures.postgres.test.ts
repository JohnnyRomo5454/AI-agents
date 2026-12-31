/*
 * Failures made on purpose, with a real server and a real worker as their own processes on a real database: a
 * worker that is killed, a database that goes away, a new version in the middle of conversations. No message is
 * lost and nothing is done twice. They need DATABASE_URL. The failures that fit in one process are in failures.test.ts.
 */
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TenantId } from "@ai-agents/contracts";
import { createLogger, randomIds, sleep, systemClock } from "@ai-agents/core";
import { Knowledge } from "@ai-agents/knowledge";
import { MockEmbeddings } from "@ai-agents/models";
import { PostgresStorage } from "@ai-agents/storage";
import { openTestDatabase } from "@ai-agents/storage/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { widgetKey } from "../src/index.ts";
import { bookings, chaosBusiness, type Faults } from "./chaos/business.ts";

vi.setConfig({ testTimeout: 120_000 });

const tenantId = "bright-home" as TenantId;
const SITE = "https://bright-home.test";
const PRICE = "How much is the oven cleaning?";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Stands between the programs and the database, to cut the line. */
async function wire(target: URL): Promise<{ url: string; cut: () => Promise<void>; mend: () => Promise<void> }> {
  const open = new Set<Socket>();
  let proxy: Server | undefined;
  let port = 0;
  const mend = async (): Promise<void> => {
    proxy = createServer((from) => {
      const to = connect(Number(target.port || 5432), target.hostname);
      for (const [socket, other] of [
        [from, to],
        [to, from],
      ] as const) {
        open.add(socket);
        socket.on("error", () => other.destroy());
        socket.on("close", () => (open.delete(socket), other.destroy()));
        socket.pipe(other);
      }
    });
    proxy.listen(port, "127.0.0.1");
    await once(proxy, "listening");
    port = (proxy.address() as AddressInfo).port;
  };
  const cut = async (): Promise<void> => {
    const closed = new Promise((resolve) => proxy?.close(resolve));
    for (const socket of open) socket.destroy();
    await closed;
  };
  await mend();
  cleanups.push(cut);
  const url = new URL(target);
  url.hostname = "127.0.0.1";
  url.port = String(port);
  return { url: url.href, cut, mend };
}

interface Program {
  process: ChildProcess;
  url: string;
  /** Resolves when the program stops at the fault it was given. */
  reached: Promise<string>;
}

async function installation() {
  const logger = createLogger({ level: "error", sink: () => undefined });
  const database = await openTestDatabase(process.env.DATABASE_URL, logger);
  cleanups.push(() => database.close());
  const folder = mkdtempSync(join(tmpdir(), "chaos-"));
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  const calendar = join(folder, "calendar.txt");
  writeFileSync(calendar, "");

  const business = chaosBusiness({ calendar });
  const storage = new PostgresStorage({ db: database.db, clock: systemClock, ids: randomIds, logger, catalog: { tools: ["search_knowledge", "book_visit", "refund"] } });
  const knowledge = new Knowledge({ storage, embeddings: [new MockEmbeddings()], tunings: business.tunings, prices: business.prices, reserveBudget: storage.reserveBudget, clock: systemClock, logger });
  await storage.saveTenant(tenantId, { name: business.name, dailyBudgetUsd: 100, retentionDays: 90 });
  // Ingest queues the price list. Tests asking for a price wait for settled() before interrupting the worker.
  for (const document of business.documents()) await knowledge.ingest(tenantId, document);
  await storage.forServer(tenantId, async ({ agents }, { widgetKeys }) => {
    await agents.save(business.blueprint);
    await widgetKeys.save({ id: "site", agentId: business.blueprint.id, allowedOrigins: [SITE] });
  });

  async function program(role: "server" | "worker", faults: { databaseUrl?: string; modelMs?: number; hang?: Faults["hang"]; port?: number } = {}): Promise<Program> {
    const child = fork(fileURLToPath(new URL("chaos/node.ts", import.meta.url)), {
      env: {
        PATH: process.env.PATH,
        ROLE: role,
        DATABASE_URL: faults.databaseUrl ?? database.url,
        SERVER_SECRET: "an-invented-secret-only-for-the-failure-tests",
        PORT: String(faults.port ?? 0),
        SECURE_COOKIES: "false",
        LOG_LEVEL: "error",
        CHAOS_CALENDAR: calendar,
        CHAOS_MODEL_MS: String(faults.modelMs ?? 0),
        ...(faults.hang === undefined ? {} : { CHAOS_HANG: faults.hang }),
      },
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    let errors = "";
    child.stderr?.on("data", (chunk: Buffer) => (errors += chunk.toString()));
    cleanups.push(async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill("SIGKILL");
      await once(child, "exit");
    });
    let ready: (url: string) => void;
    let stopped: (where: string) => void;
    const url = new Promise<string>((resolve, reject) => {
      ready = resolve;
      child.once("exit", (code) => reject(new Error(`The ${role} stopped with ${String(code)}: ${errors}`)));
    });
    const reached = new Promise<string>((resolve) => (stopped = resolve));
    child.on("message", (message: { url?: string; reached?: string }) => {
      if (message.url !== undefined) ready(message.url);
      if (message.reached !== undefined) stopped(message.reached);
    });
    return { process: child, url: await url, reached };
  }

  const query = <Row>(text: string): Promise<Row[]> => database.db.transaction(async (sql) => (await sql.query<Row>(text)).rows);
  /** What a lease does with time: the jobs of a program that is gone can be taken by another. */
  const expireLeases = () => query("update jobs set lease_until = now() - interval '1 second' where status = 'running'");
  const written = (author: "agent" | "customer" = "agent") => query<{ text: string; conversation_id: string }>(`select text, conversation_id from messages where author = '${author}' order by seq`);
  /** Nothing left to do now. What is for later, as the reminder that a person is needed, does not count. */
  const settled = async (): Promise<void> => {
    await expect.poll(async () => (await query("select 1 from jobs where status = 'running' or (status = 'queued' and run_at < now() + interval '1 minute')")).length, { timeout: 60_000, interval: 200 }).toBe(0);
    expect(await query("select type, last_error from jobs where status = 'dead'")).toEqual([]);
  };

  async function visitor(server: string) {
    const post = (base: string, path: string, body: unknown, headers: Record<string, string>) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    const session = (await (await post(server, "/v1/widget/session", { key: widgetKey(tenantId, "site") }, { origin: SITE })).json()) as { token: string };
    const headers = { authorization: `Bearer ${session.token}`, origin: SITE };
    return {
      /** What the widget gets: 0 when it could not even connect. */
      say: (id: string, text: string, base = server): Promise<number> =>
        post(base, "/v1/widget/messages", { id, text }, headers).then(
          (response) => response.status,
          () => 0,
        ),
      /** The replies it has received. */
      replies: async (base = server): Promise<string[]> => {
        const { messages } = (await (await fetch(`${base}/v1/widget/conversation`, { headers })).json()) as { messages: { author: string; text: string }[] };
        return messages.filter(({ author }) => author !== "customer").map(({ text }) => text);
      },
    };
  }

  const replied = async (who: Awaited<ReturnType<typeof visitor>>, count: number, base?: string): Promise<string[]> => {
    await expect.poll(async () => (await who.replies(base)).length, { timeout: 60_000, interval: 200 }).toBeGreaterThanOrEqual(count);
    return who.replies(base);
  };

  return { database, calendar, program, visitor, replied, expireLeases, written, settled, query };
}

describe("a worker that is killed", () => {
  it("while the model is thinking: another one answers, once", async () => {
    const { program, visitor, replied, expireLeases, written, settled } = await installation();
    const server = await program("server");
    const doomed = await program("worker", { hang: "model" });
    await settled();
    const client = await visitor(server.url);
    expect(await client.say("m1", PRICE)).toBe(202);

    await doomed.reached;
    doomed.process.kill("SIGKILL");
    await once(doomed.process, "exit");
    await program("worker");
    await expireLeases();

    expect((await replied(client, 1))[0]).toContain("$38");
    await settled();
    expect(await written()).toHaveLength(1);
  });

  it("right after the booking was made and before it was written down: it is not made again, and a person checks", async () => {
    const { calendar, program, visitor, replied, expireLeases, settled, query } = await installation();
    const server = await program("server");
    const doomed = await program("worker", { hang: "after-booking" });
    const client = await visitor(server.url);
    await client.say("m1", "I want to book a visit at 9");
    expect((await replied(client, 1))[0]).toContain("book a visit on Tuesday, July 21 at 09:00");
    await client.say("m2", "yes");

    await doomed.reached;
    doomed.process.kill("SIGKILL");
    await once(doomed.process, "exit");
    await program("worker");
    await expireLeases();

    expect((await replied(client, 2))[1]).toContain("A person from the team");
    await settled();
    expect(await query("select status, handoff_reason from conversations")).toEqual([{ status: "waiting_human", handoff_reason: "tool_failed" }]);
    await client.say("m3", "yes");
    await settled();
    expect(bookings(calendar)).toEqual(["09:00"]);
  });
});

describe("a database that goes away", () => {
  it("in the middle of conversations: nobody stops, and every message gets one answer", async () => {
    const { database, program, visitor, replied, expireLeases, written, settled } = await installation();
    const line = await wire(new URL(database.url ?? ""));
    const server = await program("server", { databaseUrl: line.url });
    const worker = await program("worker", { databaseUrl: line.url, modelMs: 800 });
    await settled();
    const clients = await Promise.all([1, 2, 3, 4].map(() => visitor(server.url)));
    const accepted = await Promise.all(clients.slice(0, 2).map((client) => client.say("m1", PRICE)));
    expect(accepted).toEqual([202, 202]);
    // With an answer half done.
    await worker.reached;

    await line.cut();
    const refused = await Promise.all(clients.slice(2).map((client) => client.say("m1", PRICE)));
    expect(refused).toEqual([503, 503]);
    await sleep(3000);
    await line.mend();

    // The widget sends again what was not taken, with the same id. Twice, to be sure.
    for (const client of clients.slice(2)) {
      await expect.poll(() => client.say("m1", PRICE), { timeout: 30_000, interval: 500 }).toBe(202);
      expect(await client.say("m1", PRICE)).toBe(202);
    }
    // Longer than an answer takes: what is still marked as running was left by the cut.
    await sleep(3000);
    await expireLeases();
    for (const client of clients) expect((await replied(client, 1))[0]).toContain("$38");
    await settled();
    expect(await written()).toHaveLength(4);
    expect(await written("customer")).toHaveLength(4);
    expect([server.process.exitCode, worker.process.exitCode]).toEqual([null, null]);
  });
});

describe("a new version in the middle of conversations", () => {
  it("lets the old programs end what they had begun, and nothing is lost or done twice", async () => {
    const { calendar, program, visitor, replied, written, settled } = await installation();
    const server = await program("server");
    const old = await program("worker", { modelMs: 1500 });
    await settled();
    const booker = await visitor(server.url);
    const others = await Promise.all([1, 2, 3].map(() => visitor(server.url)));
    await booker.say("m1", "I want to book a visit at 9");
    await replied(booker, 1);
    await booker.say("m2", "yes");
    for (const client of others) await client.say("m1", PRICE);
    // With an answer half done.
    await old.reached;

    await program("worker");
    old.process.kill("SIGTERM");
    server.process.kill("SIGTERM");
    // What is sent while there is no server is sent again, as the widget does.
    const during = await booker.say("m3", PRICE);
    const [oldExit, serverExit] = await Promise.all([old, server].map(async ({ process: child }) => (child.exitCode ?? (await once(child, "exit"))[0]) as number));
    expect([oldExit, serverExit]).toEqual([0, 0]);
    const next = await program("server", { port: Number(new URL(server.url ?? "").port) });
    if (during !== 200) expect(await booker.say("m3", PRICE, next.url)).toBe(202);

    expect((await replied(booker, 3, next.url))[1]).toContain("Your visit is booked for 09:00");
    for (const client of others) expect((await replied(client, 1, next.url))[0]).toContain("$38");
    await settled();
    expect(await written()).toHaveLength(6);
    expect(await written("customer")).toHaveLength(6);
    expect(bookings(calendar)).toEqual(["09:00"]);
  });
});
