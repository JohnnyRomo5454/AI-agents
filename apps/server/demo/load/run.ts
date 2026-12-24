/*
 * `node apps/server/demo/load/run.ts`, with DATABASE_URL of a Postgres that can create databases: many businesses
 * and many customers writing at the same time to real server and worker processes. It prints what a customer feels
 * (how long until the message is taken, and until the answer is there) and what it costs the machine.
 *
 *   BUSINESSES=50 CONVERSATIONS=500 SERVERS=1 WORKERS=2 NOISY=600 node apps/server/demo/load/run.ts
 */
import { fork, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { fileURLToPath } from "node:url";
import type { TenantId } from "@ai-agents/contracts";
import { createLogger, randomIds, sleep, systemClock } from "@ai-agents/core";
import { Knowledge } from "@ai-agents/knowledge";
import { MockEmbeddings } from "@ai-agents/models";
import { migrate, openPostgres, PostgresStorage } from "@ai-agents/storage";
import { brightHome, widgetKey } from "../../src/index.ts";

const number = (name: string, fallback: number): number => Number(process.env[name] ?? fallback);
const BUSINESSES = number("BUSINESSES", 50);
const CONVERSATIONS = number("CONVERSATIONS", 500);
const SERVERS = number("SERVERS", 1);
const WORKERS = number("WORKERS", 2);
/** Messages that one business gets at once, on top of the others. */
const NOISY = number("NOISY", 0);
/** Messages of each conversation, one after the answer to the other. */
const ROUNDS = number("ROUNDS", 2);
/** Over how long they arrive. */
const RAMP_MS = number("RAMP_MS", 10_000);
const SITE = "https://bright-home.test";
const QUESTIONS = [
  "How much is the oven cleaning?",
  "Do you clean windows?",
  "What are your opening hours?",
  "¿Cuánto cuesta la limpieza del horno?",
  "Can I cancel a visit?",
  "Which towns do you serve?",
];

const admin = process.env.DATABASE_URL;
if (admin === undefined) throw new Error("DATABASE_URL is missing: the load test needs a real Postgres");
const name = `load_${String(process.pid)}`;
const url = new URL(admin);
url.pathname = `/${name}`;

const logger = createLogger({ level: "warn" });
const { default: pg } = await import("pg");
const outside = new pg.Client({ connectionString: admin });
await outside.connect();
await outside.query(`create database ${name}`);

const db = await openPostgres({ url: url.href, logger });
await migrate(db);
const storage = new PostgresStorage({ db, clock: systemClock, ids: randomIds, logger, catalog: { tools: ["search_knowledge", "check_order_or_job", "create_lead"] } });
const knowledge = new Knowledge({ storage, embeddings: [new MockEmbeddings()], tunings: brightHome.tunings, prices: brightHome.prices, reserveBudget: storage.reserveBudget, clock: systemClock, logger });

const businesses = Array.from({ length: BUSINESSES }, (_, index) => `business-${String(index + 1).padStart(3, "0")}` as TenantId);
for (const tenantId of businesses) {
  await storage.saveTenant(tenantId, { name: tenantId, dailyBudgetUsd: 1000, retentionDays: 90 });
  for (const document of brightHome.documents()) await knowledge.ingest(tenantId, document);
  await storage.forServer(tenantId, async ({ agents }, { widgetKeys }) => {
    await agents.save(brightHome.blueprint);
    await widgetKeys.save({ id: "site", agentId: brightHome.blueprint.id, allowedOrigins: [SITE] });
  });
}

const env = (role: string): NodeJS.ProcessEnv => ({
  ...process.env,
  DATABASE_URL: url.href,
  SERVER_SECRET: "an-invented-secret-only-for-the-load-test",
  ROLE: role,
  PORT: "0",
  HEALTH_PORT: role === "worker" ? "0" : "",
  TRUST_PROXY: "true",
  SECURE_COOKIES: "false",
  LOG_LEVEL: "warn",
});

const children: ChildProcess[] = [];
const startOne = (role: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(new URL("node.ts", import.meta.url)), { env: env(role), stdio: ["ignore", "inherit", "inherit", "ipc"] });
    children.push(child);
    child.once("message", (message) => resolve((message as { url?: string }).url ?? ""));
    child.once("exit", (code) => reject(new Error(`A ${role} stopped with ${String(code)}`)));
  });
const urls = await Promise.all(Array.from({ length: SERVERS }, () => startOne("server")));
await Promise.all(Array.from({ length: WORKERS }, () => startOne("worker")));

const counter = new pg.Client({ connectionString: url.href });
await counter.connect();
const pendingJobs = async (): Promise<number> => Number((await counter.query<{ n: string }>("select count(*) as n from jobs where status in ('queued', 'running')")).rows[0]?.n ?? 0);

console.log(`Indexing the documents of ${String(BUSINESSES)} businesses...`);
while ((await pendingJobs()) > 0) await sleep(500);

interface Visitor {
  url: string;
  headers: Record<string, string>;
  replies: (() => void)[];
  unread: number;
}

const streams = new AbortController();
const failures = new Map<string, number>();
const fail = (what: string): void => void failures.set(what, (failures.get(what) ?? 0) + 1);

async function visitor(tenantId: TenantId, index: number): Promise<Visitor> {
  const base = urls[index % urls.length] ?? "";
  const address = `10.${String((index >> 16) & 255)}.${String((index >> 8) & 255)}.${String(index & 255)}`;
  const headers = { origin: SITE, "x-forwarded-for": address, "content-type": "application/json" };
  const response = await fetch(`${base}/v1/widget/session`, { method: "POST", headers, body: JSON.stringify({ key: widgetKey(tenantId, "site") }) });
  const { token } = (await response.json()) as { token: string };
  const self: Visitor = { url: base, headers: { ...headers, authorization: `Bearer ${token}` }, replies: [], unread: 0 };
  const events = await fetch(`${base}/v1/widget/events`, { headers: self.headers, signal: streams.signal });
  void (async () => {
    let text = "";
    const decoder = new TextDecoder();
    for await (const chunk of events.body ?? []) {
      text += decoder.decode(chunk as Uint8Array, { stream: true });
      let end: number;
      while ((end = text.indexOf("\n\n")) >= 0) {
        const event = text.slice(0, end);
        text = text.slice(end + 2);
        if (!event.includes("event: message") || event.includes('"author":"customer"')) continue;
        const next = self.replies.shift();
        if (next === undefined) self.unread++;
        else next();
      }
    }
  })().catch(() => undefined);
  return self;
}

const accepted: number[] = [];
const answered: number[] = [];
const noisyAnswered: number[] = [];
const ANSWER_LIMIT_MS = 180_000;

async function ask(one: Visitor, id: string, text: string, into: number[]): Promise<void> {
  const from = performance.now();
  const reply = new Promise<boolean>((resolve) => {
    const late = setTimeout(() => resolve(false), ANSWER_LIMIT_MS);
    one.replies.push(() => {
      clearTimeout(late);
      resolve(true);
    });
  });
  const response = await fetch(`${one.url}/v1/widget/messages`, { method: "POST", headers: one.headers, body: JSON.stringify({ id, text }) }).catch(() => undefined);
  if (response?.status !== 202) return fail(`message refused with ${String(response?.status ?? "no answer")}`);
  accepted.push(performance.now() - from);
  if (await reply) into.push(performance.now() - from);
  else fail("no answer in three minutes");
}

/** CPU seconds and memory of a process, from Linux. */
const usage = (pid: number): { cpu: number; mb: number } => {
  try {
    const stat = readFileSync(`/proc/${String(pid)}/stat`, "utf8").split(") ")[1]?.split(" ") ?? [];
    const rss = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${String(pid)}/status`, "utf8"))?.[1] ?? "0";
    return { cpu: (Number(stat[11]) + Number(stat[12])) / 100, mb: Math.round(Number(rss) / 1024) };
  } catch {
    return { cpu: 0, mb: 0 };
  }
};
const statements = async (): Promise<number> => Number((await counter.query<{ n: string }>("select xact_commit + xact_rollback as n from pg_stat_database where datname = current_database()")).rows[0]?.n ?? 0);

console.log(`Opening ${String(CONVERSATIONS + NOISY)} conversations...`);
const quiet: Visitor[] = [];
// The busy business has only its flood: what is measured apart is what the others feel.
const others = NOISY > 0 ? businesses.slice(1) : businesses;
const noisy: Visitor[] = [];
for (let from = 0; from < CONVERSATIONS; from += 50) {
  quiet.push(...(await Promise.all(Array.from({ length: Math.min(50, CONVERSATIONS - from) }, (_, i) => visitor(others[(from + i) % others.length] as TenantId, from + i)))));
}
for (let from = 0; from < NOISY; from += 50) {
  noisy.push(...(await Promise.all(Array.from({ length: Math.min(50, NOISY - from) }, (_, i) => visitor(businesses[0] as TenantId, CONVERSATIONS + from + i)))));
}

const before = { statements: await statements(), usage: children.map((child) => usage(child.pid ?? 0)) };
const began = performance.now();
let mostPending = 0;
let mostRunning = 0;
const watching = new AbortController();
void (async () => {
  while (!watching.signal.aborted) {
    mostPending = Math.max(mostPending, await pendingJobs());
    const now = await counter.query<{ n: string }>("select count(*) as n from jobs where status = 'running'");
    mostRunning = Math.max(mostRunning, Number(now.rows[0]?.n ?? 0));
    await sleep(1000, watching.signal).catch(() => undefined);
  }
})();

const conversation = async (one: Visitor, index: number, into: number[], rampMs: number): Promise<void> => {
  await sleep((index / Math.max(1, CONVERSATIONS)) * rampMs);
  for (let round = 0; round < ROUNDS; round++) await ask(one, `m${String(round)}`, QUESTIONS[(index + round) % QUESTIONS.length] ?? "", into);
};
// The noisy business sends everything at once, just before the others begin.
const flood = Promise.all(noisy.map((one, index) => conversation(one, index, noisyAnswered, 0)));
if (NOISY > 0) await sleep(1000);
await Promise.all(quiet.map((one, index) => conversation(one, index, answered, RAMP_MS)));
await flood;

const seconds = (performance.now() - began) / 1000;
watching.abort();
const after = { statements: await statements(), usage: children.map((child) => usage(child.pid ?? 0)) };

const at = (values: number[], share: number): string => {
  const sorted = [...values].sort((a, b) => a - b);
  return ((sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? 0) / 1000).toFixed(2);
};
const line = (label: string, values: number[]): void => console.log(`${label.padEnd(34)} n=${String(values.length).padStart(5)}  p50 ${at(values, 0.5)} s  p95 ${at(values, 0.95)} s  p99 ${at(values, 0.99)} s  max ${at(values, 1)} s`);
console.log(`
Machine: ${String(cpus().length)} × ${cpus()[0]?.model.trim() ?? "CPU"}, ${String(Math.round(totalmem() / 2 ** 30))} GiB. Postgres, ${String(SERVERS)} server and ${String(WORKERS)} worker processes, all on it.
${String(BUSINESSES)} businesses, ${String(CONVERSATIONS)} conversations of ${String(ROUNDS)} messages arriving over ${String(RAMP_MS / 1000)} s${NOISY > 0 ? `, and ${String(NOISY)} more of one business at once` : ""}. Model: ${process.env.LOAD_MODEL_MS ?? "900"} ms median per call.
`);
line("Message taken", accepted);
line("Answer on screen", answered);
if (NOISY > 0) line("Answer, the busy business", noisyAnswered);
console.log(`
Total ${seconds.toFixed(1)} s, ${((answered.length + noisyAnswered.length) / seconds).toFixed(1)} answers per second. Most jobs waiting at once: ${String(mostPending)}, and running: ${String(mostRunning)}. Transactions: ${String(after.statements - before.statements)}.`);
children.forEach((child, index) => {
  const [was, is] = [before.usage[index], after.usage[index]];
  console.log(`  ${index < SERVERS ? "server" : "worker"} ${String(child.pid)}: ${((is?.cpu ?? 0) - (was?.cpu ?? 0)).toFixed(1)} s of CPU, ${String(is?.mb ?? 0)} MB`);
});
const jobs = await counter.query<{ type: string; n: string; wait: string; run: string }>(
  `select type, count(*) as n,
          percentile_cont(0.95) within group (order by extract(epoch from started_at - run_at)) as wait,
          percentile_cont(0.95) within group (order by extract(epoch from finished_at - started_at)) as run
   from jobs where status = 'done' and type in ('answer', 'send') group by type order by type`,
);
for (const { type, n, wait, run } of jobs.rows) console.log(`  jobs "${type}" ×${n}: p95 ${Number(wait).toFixed(2)} s waiting and ${Number(run).toFixed(2)} s running`);
console.log(failures.size === 0 ? "No failures." : `Failures: ${[...failures].map(([what, times]) => `${what} ×${String(times)}`).join(", ")}`);

streams.abort();
for (const child of children) child.kill("SIGTERM");
await Promise.all(children.map((child) => new Promise((resolve) => (child.exitCode === null ? child.once("exit", resolve) : resolve(undefined)))));
await counter.end();
await db.close();
await outside.query(`drop database ${name} with (force)`);
await outside.end();
process.exit(failures.size === 0 ? 0 : 1);
