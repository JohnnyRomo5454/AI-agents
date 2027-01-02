/** A server that answers the phone of the invented businesses of `examples/phones`, with a stand-in for everything outside. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FakeResend, FakeTelegram, FakeTwilio, FakeWhatsApp } from "@ai-agents/channels/testing";
import { byHost, fakeGoogleCalendar, fakeServer, fakeServiceAccount, fakeSheets } from "@ai-agents/connectors/testing";
import type { ModelProvider, RawRequest, TenantId } from "@ai-agents/contracts";
import { Alerts, createLogger, ManualClock, MockAlertChannel, sequentialIds } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { openTestDatabase } from "@ai-agents/storage/testing";
import { FakeRetell, playCallOfRetell, type CallScriptOfRetell, type ScriptMoment } from "@ai-agents/voice/testing";
import { onTestFinished, vi } from "vitest";
import { brightHome } from "../src/demo/bright-home.ts";
import { assemble, createApp, type Listener } from "../src/index.ts";
import { readBusinessFile, type WrittenBusiness } from "../src/phone/business-file.ts";
import type { BusinessFolder } from "../src/phone/folder.ts";
import type { Keys } from "../src/phone/keys.ts";

vi.setConfig({ testTimeout: 30_000 });

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** Monday, July 20, at 10:00 in Vancouver. */
export const NOW = "2026-07-20T17:00:00.000Z";
export const PUBLIC_URL = "https://calls.arce.test";
export const LAURA = "+16045550142";

const EXAMPLES = join(import.meta.dirname, "../../../examples/phones/businesses");
export const example = (id: string): WrittenBusiness => JSON.parse(readFileSync(join(EXAMPLES, id, "business.json"), "utf8")) as WrittenBusiness;

export interface PhoneWorldOptions {
  /** By its id, changed or not. Default: the three examples. */
  businesses?: Record<string, WrittenBusiness>;
  now?: string;
  /** Who answers the written messages. */
  model?: ModelProvider;
  /** Their assistant in Retell, as `create` leaves it. */
  agents?: Record<string, string>;
  /** Who hears their voice messages. */
  listen?: Listener;
}

export async function createPhoneWorld({ businesses = Object.fromEntries(["limpieza-arce", "pinturas-olmo", "techos-cumbre"].map((id) => [id, example(id)])), now = NOW, model, listen, agents = {} }: PhoneWorldOptions = {}) {
  const lines: string[] = [];
  const logger = createLogger({ level: "debug", sink: (line) => lines.push(line) });
  const database = await openTestDatabase(process.env.DATABASE_URL, logger);
  const clock = new ManualClock(now);
  const alerts = new MockAlertChannel();
  const [telegram, resend, twilio, whatsapp] = [new FakeTelegram(), new FakeResend(), new FakeTwilio(), new FakeWhatsApp()];
  const numbers = Object.values(businesses).flatMap(({ line }) => line.number ?? []);
  const retell = new FakeRetell({ numbers });
  for (const agentId of Object.values(agents)) retell.addAgent(agentId);
  const robot = fakeServiceAccount(clock, "calls@demo-project.iam.gserviceaccount.test");
  const calendars = Object.values(businesses).flatMap(({ visits }) => (visits === undefined || visits.calendar === "cal" ? [] : [visits.calendar.google]));
  const google = fakeGoogleCalendar(Object.fromEntries(calendars.map((id) => [id, "robot-1"])));
  const sheetId = Object.values(businesses).find(({ sheet }) => sheet !== undefined)?.sheet?.id ?? "none";
  const sheets = fakeSheets(sheetId, "robot-1");
  const crm = fakeServer(() => ({ body: { status: "accepted", leadId: "lead_1" } }));
  // The access lasts an hour, and the tests go on for days.
  for (let index = 2; index < 500; index++) {
    sheets.tokens.add(`robot-${index}`);
    for (const id of calendars) google.tokens.get(id)?.add(`robot-${index}`);
  }

  const keys: Keys = {
    RETELL_API_KEY: retell.apiKey,
    TELEGRAM_BOT_TOKEN: telegram.botToken,
    RESEND_API_KEY: resend.apiKey,
    WHATSAPP_ACCESS_TOKEN: whatsapp.accessToken,
    WHATSAPP_PHONE_NUMBER_ID: whatsapp.phoneNumberId,
    TWILIO_ACCOUNT_SID: twilio.accountSid,
    TWILIO_AUTH_TOKEN: twilio.authToken,
    CRM_WEBHOOK_SECRET: "a-secret-of-the-crm",
    "google.json": robot.file,
  };
  const folderOf = ([id, written]: [string, WrittenBusiness]): BusinessFolder => {
    const read = readBusinessFile(JSON.stringify(written));
    if ("problems" in read) throw new Error(read.problems.join("\n"));
    const agentId = agents[id];
    return { id, path: "", file: read.business, keys, ...(agentId === undefined ? {} : { agentId }) };
  };
  let tokens = 0;
  // Two servers never make the same one.
  const ids = sequentialIds();
  // The same codes every time, and never the same one twice.
  let state = 20;
  const random = (): number => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647;
  const create = (files: Record<string, WrittenBusiness>) =>
    assemble({
      db: database.db,
      model: model ?? brightHome.model(),
      expectedModel: "mock-1",
      prices: brightHome.prices,
      embeddings: new MockEmbeddings(),
      tunings: brightHome.tunings,
      tools: [],
      clock,
      ids,
      logger,
      alerts: new Alerts({ channels: [alerts], clock }),
      serverSecret: "a-test-secret-of-the-server-that-signs",
      token: () => `token${String(++tokens).padStart(4, "0")}`,
      settings: { publicUrl: PUBLIC_URL },
      fetch: { whatsapp: whatsapp.fetch },
      ...(listen === undefined ? {} : { listen }),
      wait: async () => undefined,
      phones: {
        businesses: Object.entries(files).map(folderOf),
        random,
        fetch: { telegram: telegram.fetch, email: resend.fetch, sms: twilio.fetch, whatsapp: whatsapp.fetch, retell: retell.fetch, crm: crm.fetch as typeof fetch, google: byHost({ "oauth2.googleapis.com": robot.fetch, "www.googleapis.com": google.fetch, "sheets.googleapis.com": sheets.fetch }) as typeof fetch },
      },
    });
  const { runtime, createWorker } = create(businesses);
  await runtime.phones?.prepare();
  const worker = createWorker({ random: () => 1 });
  const app = createApp(runtime, { checkAnswers: true });
  onTestFinished(async () => {
    await runtime.phones?.idle();
    await database.close();
  });

  const deliverTo = async (path: string, { headers, body }: RawRequest): Promise<Response> => app.request(path, { method: "POST", headers: headers, body: Buffer.from(body) });
  /** As the platform does it: an answer that is not good is a failure. */
  const deliver = (id: string) => async (request: RawRequest): Promise<unknown> => {
    const response = await deliverTo(`/v1/voice/retell/${id}`, request);
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    return response.json();
  };
  let calls = 0;
  /** Plays a whole call, and gives everything that happened in it. */
  async function call(id: string, script: Partial<CallScriptOfRetell> & Pick<CallScriptOfRetell, "lines">): Promise<ScriptMoment[]> {
    const line = runtime.phones?.lineOf(id);
    if (line === undefined) throw new Error(`There is no phone of ${id}`);
    const moments: ScriptMoment[] = [];
    const whole: CallScriptOfRetell = { callId: `call_${++calls}`, from: LAURA, to: line.file.line.number ?? "", greeting: line.blueprint.greeting[line.blueprint.languages[0] ?? "en"], ...script };
    for await (const moment of playCallOfRetell({ retell, clock, deliver: deliver(id) }, whole)) moments.push(moment);
    return moments;
  }
  /** Lets the time pass, half an hour each time, and does everything when it is due. */
  const pass = async (ms: number): Promise<void> => {
    for (let left = ms; left >= 0; left -= 30 * MINUTE) {
      clock.advance(Math.min(left, 30 * MINUTE));
      await worker.runDue();
    }
  };
  /** As when this server was stopped all that time. */
  const jump = async (moment: string): Promise<void> => {
    clock.advance(Date.parse(moment) - clock.now().getTime());
    await worker.runDue();
  };
  const passUntil = (moment: string): Promise<void> => pass(Date.parse(moment) - clock.now().getTime());
  const tenant = (id: string): TenantId => id as TenantId;
  const dead = async (id: string) => (await runtime.storage.forTenant(tenant(id), (store) => store.jobs.listDead({}))).items;

  return { db: database.db, runtime, app, worker, clock, alerts, telegram, resend, twilio, whatsapp, retell, robot, google, sheets, crm, lines, keys, create, deliverTo, deliver, call, pass, passUntil, jump, tenant, dead };
}
export type PhoneWorld = Awaited<ReturnType<typeof createPhoneWorld>>;

