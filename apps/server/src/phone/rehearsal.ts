/**
 * The phone of a business, tried without anything outside: no accounts, no keys, nothing is written to anybody. What
 * decides, books and writes the notices is the same code that answers the real calls.
 */
import type { MessengerName, RawRequest, TextMessage, TenantId } from "@ai-agents/contracts";
import { Alerts, createLogger, ManualClock, randomIds, systemClock } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { migrate, openPglite } from "@ai-agents/storage";
import type { Hono } from "hono";
import { assemble } from "../create.ts";
import { brightHome } from "../demo/bright-home.ts";
import { createApp } from "../http/app.ts";
import { voicePath } from "../http/phone.ts";
import type { AppEnv } from "../http/routes.ts";
import { randomToken } from "../secrets.ts";
import type { BusinessFolder } from "./folder.ts";
import type { PhoneLine } from "./line.ts";

/** What would have been written to somebody. */
export interface Written extends TextMessage {
  at: Date;
  by: MessengerName;
}

export interface Rehearsal {
  line: PhoneLine;
  clock: ManualClock;
  /** Everything written until now, in order. */
  written: Written[];
  /** The rows of the sheet. */
  rows: Record<string, unknown>[];
  /** Signs what the platform delivers. */
  signingKey: string;
  /** Delivers it, and gives back the answer as the platform would get it. */
  request: (request: RawRequest) => Promise<Response>;
  /** The same, already read. */
  deliver: (request: RawRequest) => Promise<unknown>;
  /** Lets the time pass until everything that the calls left waiting is done. */
  finish: () => Promise<void>;
  close: () => Promise<void>;
}

/** What every business has waiting, whatever happens in its calls. */
const REGULAR = ["phone.weekly", "phone.limit"];

export interface RehearsalOptions {
  now?: Date | string;
  /** The secrets and ids of the trial. By default, new ones. */
  repeatable?: true;
  /** Of an account that is real: then the calls that it signs are answered. */
  signingKey?: string;
}

export async function openRehearsal(business: BusinessFolder, { now = systemClock.now(), repeatable, signingKey = "a-key-only-for-the-trial" }: RehearsalOptions = {}): Promise<Rehearsal> {
  const clock = new ManualClock(now);
  const written: Written[] = [];
  const rows: Record<string, unknown>[] = [];
  const db = await openPglite();
  await migrate(db);
  let state = 20;
  const { runtime, createWorker } = assemble({
    db,
    model: brightHome.model(),
    expectedModel: "mock-1",
    prices: brightHome.prices,
    embeddings: new MockEmbeddings(),
    tunings: brightHome.tunings,
    tools: [],
    clock,
    ids: randomIds,
    logger: createLogger({ level: "error" }),
    alerts: new Alerts({ channels: [], clock }),
    serverSecret: randomToken(),
    phones: {
      businesses: [business],
      ...(repeatable === true ? { random: () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647 } : {}),
      stage: {
        signingKey,
        messenger: (name) => ({
          name,
          send: async (message) => {
            written.push({ ...message, by: name, at: clock.now() });
            return { externalId: `trial-${written.length}` };
          },
        }),
        sheet: { header: async () => [], add: async (_, __, added) => void rows.push(...added) },
      },
    },
  });
  await runtime.phones?.prepare();
  const line = runtime.phones?.lineOf(business.id);
  if (line === undefined) throw new Error("The phone was not prepared");
  const worker = createWorker();
  const app: Hono<AppEnv> = createApp(runtime);
  const tenantId = business.id as TenantId;
  const request = async ({ headers, body }: RawRequest): Promise<Response> => app.request(voicePath(line), { method: "POST", headers: headers, body: Buffer.from(body) });

  return {
    line,
    clock,
    written,
    rows,
    signingKey,
    request,
    deliver: async (one) => {
      const response = await request(one);
      if (!response.ok) throw new Error(`The server answered ${response.status}`);
      return response.json();
    },
    finish: async () => {
      await line.gateway.idle();
      for (;;) {
        const { rows: next } = await db.transaction((sql) => sql.query<{ at: Date | null }>("select min(run_at) as at from jobs where tenant_id = $1 and status = 'queued' and type <> all($2::text[])", [tenantId, REGULAR]));
        const at = next[0]?.at ?? null;
        if (at === null) return;
        clock.advance(Math.max(0, new Date(at).getTime() - clock.now().getTime()));
        await worker.runDue();
      }
    },
    close: async () => {
      await runtime.phones?.idle();
      await db.close();
    },
  };
}
