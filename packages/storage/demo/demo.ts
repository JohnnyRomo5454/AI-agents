/** Two clients in one database, and jobs that survive a crash. No keys, no network, same output every time. */
import type { TenantId } from "@ai-agents/contracts";
import { AppError } from "@ai-agents/contracts";
import { Alerts, ManualClock, MockAlertChannel, createLogger, sequentialIds } from "@ai-agents/core";
import { PostgresJobWorker, PostgresStorage, migrate, openPglite } from "../src/index.ts";

const print = (line = ""): void => console.log(line);
const clock = new ManualClock("2026-01-05T10:00:00Z");
const logger = createLogger({ level: "error", sink: () => undefined });
const alerts = new MockAlertChannel();

const db = await openPglite();
print(`Migrations applied: ${(await migrate(db)).join(", ")}`);
const storage = new PostgresStorage({ db, clock, ids: sequentialIds(), logger, catalog: { tools: [] } });

const brightHome = "bright-home" as TenantId;
const northDental = "north-dental" as TenantId;

/** Creates an invented client with one agent and one conversation. */
async function createClient(tenantId: TenantId, name: string): Promise<string> {
  await storage.saveTenant(tenantId, { name, dailyBudgetUsd: 1, retentionDays: 90 });
  return storage.forTenant(tenantId, async ({ agents, conversations }) => {
    const { id, version } = await agents.save({
      id: "support",
      name: `${name} assistant`,
      purpose: "Answers questions.",
      instructions: "",
      tone: "Short.",
      languages: ["en"],
      tools: [],
      collections: [],
      limits: { maxSteps: 4, maxToolCalls: 4, maxCostUsd: 0.05, timeoutMs: 10_000 },
      handoff: { maxUnanswered: 2, sensitiveTopics: [], message: { en: "A person will write to you.", es: "" } },
      greeting: { en: "Hi, I am an AI assistant.", es: "" },
    });
    const customer = { channelUserId: "555-0101" };
    return (await conversations.create({ channel: "whatsapp", agentId: id, agentVersion: version, customer, language: "en", status: "ai" })).id;
  });
}

const laura = await createClient(brightHome, "Bright Home");
const marta = await createClient(northDental, "North Dental");

print("\n1. Each client sees only its own rows");
const found = await storage.forTenant(northDental, ({ conversations }) => conversations.get(laura));
print(`   North Dental asks for the conversation of Bright Home: ${found === null ? "it does not exist" : "LEAKED"}`);
const { rows } = await db.transaction(async (sql) => {
  await sql.query("select set_config('role', 'ai_agents_app', true)");
  return sql.query("select * from conversations");
});
print(`   A query that forgets the client gets ${rows.length} rows`);

print("\n2. The same delivery twice is one message and one job");
async function receive(tenantId: TenantId, conversationId: string, externalId: string, text: string): Promise<void> {
  const created = await storage.forTenant(tenantId, async ({ messages, jobs }) => {
    const saved = await messages.add({ conversationId, author: "customer", text, citations: [], externalId });
    await jobs.enqueue({ type: "answer", payload: { text }, conversationId, concurrencyKey: conversationId, dedupeKey: `answer:${externalId}` });
    return saved.created;
  });
  print(`   "${text}": ${created ? "saved" : "it was already here"}`);
}
for (const [id, text] of [["m1", "Hi"], ["m2", "Are you open today?"], ["m2", "Are you open today?"], ["m3", "And tomorrow?"]] as const) {
  await receive(brightHome, laura, id, text);
}
await receive(northDental, marta, "m1", "I want an appointment");

print("\n3. A worker dies in the middle of the first job. Another one ends it, and the conversation keeps its order");
const now = clock.now();
await storage.forWorker((sql) =>
  sql.query("select * from claim_job('{answer}', $1::timestamptz, $2::timestamptz)", [now.toISOString(), new Date(now.getTime() + 60_000).toISOString()]),
);
clock.advance(60_000);
const worker = new PostgresJobWorker({ storage, clock, logger, alerts: new Alerts({ channels: [alerts], clock }), random: () => 1 });
worker.on("answer", async ({ tenantId, payload, attempt }) => {
  print(`   ${tenantId.padEnd(12)} attempt ${attempt}  "${(payload as { text: string }).text}"`);
  clock.advance(100);
});
await worker.runDue();

print("\n4. A job that keeps failing is not lost: it stops, somebody is told, and it can be tried again");
worker.on("export", async () => Promise.reject(new AppError("unavailable", "The accounting system is down")));
await storage.forTenant(brightHome, ({ jobs }) => jobs.enqueue({ type: "export", payload: null, maxAttempts: 3 }));
for (let round = 0; round < 3; round++) {
  await worker.runDue();
  clock.advance(60_000);
}
for (const { title, message, tenantId } of alerts.sent) print(`   Alert for ${tenantId}: ${title}. ${message}`);

print("\n5. The budget of a day: ten runs at the same time ask for $0.30 each, and the limit is $1");
const reservations = await Promise.all(Array.from({ length: 10 }, () => storage.reserveBudget(brightHome, 0.3)));
print(`   ${reservations.filter((one) => one !== null).length} can go on, ${reservations.filter((one) => one === null).length} must stop`);

print("\n6. A person asks to be forgotten");
const erased = await storage.forTenant(brightHome, ({ privacy }) => privacy.eraseCustomer("whatsapp", "555-0101"));
print(`   Deleted: ${Object.entries(erased).filter(([, count]) => count > 0).map(([kind, count]) => `${count} ${kind}`).join(", ")}`);
const other = await storage.forTenant(northDental, ({ conversations }) => conversations.get(marta));
print(`   The person with the same phone at North Dental ${other === null ? "is gone too: WRONG" : "is still there"}`);
await db.close();
