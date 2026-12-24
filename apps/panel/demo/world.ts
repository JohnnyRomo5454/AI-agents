/**
 * The server of the demo of the panel: two invented businesses, their month of activity, and fake providers in
 * place of WhatsApp and Telegram, so nothing leaves the machine and no key is needed.
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { FakeTelegram, FakeWhatsApp } from "@ai-agents/channels/testing";
import { googleProvider, quickbooksProvider } from "@ai-agents/connectors";
import { fakeOAuth, type FakeOAuth } from "@ai-agents/connectors/testing";
import type { TenantId } from "@ai-agents/contracts";
import { Alerts, createLogger, randomIds } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { assemble, connectChannel, createApp, DEFAULT_SETTINGS, seedDemo, type Assembly, type DemoBusiness } from "@ai-agents/server";
import { migrate, openPglite, openPostgres, type Database } from "@ai-agents/storage";
import { brightHomeDemo, harborDental } from "./businesses.ts";
import { DemoClock } from "./clock.ts";
import { brightHomeHistory, dentalHistory, type Seeding } from "./history.ts";

export const PASSWORD = "demo-password";
/** The site of the demo of the chat, which may talk to the server. */
export const SITE = "https://bright-home.test";

export interface World {
  assembly: Assembly;
  db: Database;
  /** The one the server reads: it can be moved, and then left to follow the real time again. */
  clock: DemoClock;
  /** True when the history was written now. False when the database already had it. */
  seeded: boolean;
  /** Stands for Google and Intuit: accounts are connected without leaving the machine. */
  oauth: FakeOAuth;
  serve: (port: number, panel: ReadonlyMap<string, Uint8Array>, widget?: string) => Promise<{ url: string; stop: () => Promise<void> }>;
  close: () => Promise<void>;
}

export interface WorldOptions {
  databaseUrl?: string;
  /** A folder of PGlite, to keep the data. */
  folder?: string;
  serverSecret: string;
  logLevel?: "info" | "warn" | "error";
  /** Without the month of activity: only the businesses and their people. */
  history?: boolean;
}

interface Member {
  id: string;
  name: string;
  role: "owner" | "agent" | "viewer";
}

const TEAMS: Record<string, Member[]> = {
  "bright-home": [
    { id: "demo-owner", name: "Dana Ruiz", role: "owner" },
    { id: "marta", name: "Marta Vega", role: "agent" },
    { id: "sam", name: "Sam Lee", role: "viewer" },
  ],
  "harbor-dental": [
    { id: "demo-owner", name: "Priya Shah", role: "owner" },
    { id: "leo", name: "Leo Fuentes", role: "agent" },
  ],
};

export const emailOf = (tenantId: string, { id, role }: Member): string => `${id === "demo-owner" ? "owner" : role === "agent" ? "team" : role}@${tenantId}.test`;

export async function openWorld({ databaseUrl, folder, serverSecret, logLevel = "warn", history = true }: WorldOptions): Promise<World> {
  const logger = createLogger({ level: logLevel, secrets: [serverSecret] });
  const db = databaseUrl === undefined ? await openPglite(folder) : await openPostgres({ url: databaseUrl, logger });
  await migrate(db);
  const clock = new DemoClock();
  const whatsapp = new FakeWhatsApp();
  const telegram = new FakeTelegram();
  const business = brightHomeDemo;
  const oauth = fakeOAuth();
  const app = { clientId: "demo-app", clientSecret: "demo-secret" };
  const providers = [googleProvider(app), quickbooksProvider(app)];
  const assembly = assemble({
    db,
    model: business.model(),
    expectedModel: "mock-1",
    prices: business.prices,
    embeddings: new MockEmbeddings(),
    tunings: business.tunings,
    tools: business.tools,
    ...(business.reader === undefined ? {} : { documents: business.reader() }),
    ...(business.evaluations === undefined ? {} : { evaluations: business.evaluations }),
    clock,
    ids: randomIds,
    logger,
    alerts: new Alerts({ channels: [], logger }),
    serverSecret,
    // Somebody who is showing the demo changes of account many times in a minute.
    settings: { secureCookies: false, limits: { ...DEFAULT_SETTINGS.limits, loginsPerMinute: 120 } },
    fetch: { whatsapp: whatsapp.fetch, telegram: telegram.fetch },
    connections: { providers, redirectUri: "http://localhost/panel/connected", fetch: oauth.fetch },
  });
  const { runtime } = assembly;
  const { storage } = runtime;
  const worker = assembly.createWorker();
  const documentWorker = assembly.createDocumentWorker();
  const now = new Date();
  const seeding: Seeding = { assembly, worker, documentWorker, clock, now };

  let seeded = false;
  const businesses: DemoBusiness[] = [brightHomeDemo, harborDental];
  for (const one of businesses) {
    const { tenantId } = one;
    if ((await storage.getTenant(tenantId)) !== null) continue;
    seeded = true;
    // The business and its documents are a month old: its history starts after them.
    clock.set(new Date(now.getTime() - 31 * 86_400_000));
    await seedDemo(assembly, worker, [SITE], one);
    await people(assembly, tenantId);
    await connectChannel(runtime, {
      channel: "whatsapp",
      tenantId,
      agentId: "support",
      phoneNumberId: whatsapp.phoneNumberId,
      appSecret: whatsapp.appSecret,
      verifyToken: whatsapp.verifyToken,
      accessToken: whatsapp.accessToken,
    });
    await connectChannel(runtime, { channel: "telegram", tenantId, agentId: "support", botToken: telegram.botToken, secretToken: telegram.secretToken });
    // A cap that the month of the demo is visibly inside of.
    await storage.saveTenant(tenantId, { name: one.name, dailyBudgetUsd: 1, retentionDays: 90 });
    if (!history) continue;
    const team = TEAMS[tenantId] ?? [];
    const agent = `user:${team.find(({ role }) => role === "agent")?.id ?? "demo-owner"}`;
    const write = one === harborDental ? dentalHistory : brightHomeHistory;
    await write(seeding, tenantId, { attendant: agent, others: team.filter(({ role }) => role !== "viewer").map(({ id }) => `user:${id}`) });
  }
  clock.follow();

  runtime.demoAccounts.push(
    ...businesses.flatMap(({ tenantId, name }) =>
      (TEAMS[tenantId] ?? []).map((member) => ({ business: tenantId, businessName: name, email: emailOf(tenantId, member), password: PASSWORD, role: member.role })),
    ),
  );

  return {
    assembly,
    db,
    clock,
    seeded,
    oauth,
    serve: async (port, panel, widget) => {
      const closing = new AbortController();
      const app = createApp(runtime, { closing: closing.signal, panel, ...(widget === undefined ? {} : { widget }) });
      let server: ServerType | undefined;
      const listening = await new Promise<number>((resolve, reject) => {
        server = serve({ fetch: app.fetch, port }, (info) => resolve(info.port));
        server.once("error", reject);
      });
      // There is nobody to ask for permission here: "Connect" comes straight back to the panel with a code.
      for (const provider of providers) provider.authorizeUrl = `http://localhost:${listening}/panel/connected?code=demo-code`;
      worker.start();
      documentWorker?.start();
      return {
        url: `http://localhost:${listening}`,
        stop: async () => {
          closing.abort();
          const running = server;
          if (running !== undefined) {
            if ("closeAllConnections" in running) running.closeAllConnections();
            await new Promise<void>((resolve) => running.close(() => resolve()));
          }
          await Promise.all([worker.stop(), documentWorker?.stop()]);
        },
      };
    },
    close: () => db.close(),
  };
}

/** The secret of a database that lives in a folder is kept next to it: what it encrypted must open again. */
export async function folderSecret(folder: string): Promise<string> {
  const file = `${folder}.secret`;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, randomBytes(32).toString("base64url"), { flag: "wx", mode: 0o600 }).catch((error: unknown) => {
    if ((error as { code?: string }).code !== "EEXIST") throw error;
  });
  return readFile(file, "utf8");
}

/** The same password for all of them: they only exist in the demo. */
async function people({ runtime }: Assembly, tenantId: TenantId): Promise<void> {
  await runtime.storage.forServer(tenantId, async (_, server) => {
    const owner = await server.users.byEmail(`owner@${tenantId}.test`);
    if (owner === null) return;
    for (const member of TEAMS[tenantId] ?? []) {
      await server.users.save({ id: member.id, email: emailOf(tenantId, member), name: member.name, role: member.role, passwordHash: owner.passwordHash });
    }
  });
}
