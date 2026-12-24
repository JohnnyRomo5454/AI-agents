/*
 * One business with its accounts connected. A chat of its website ends in a lead of its CRM, a phone call in an
 * event of its calendar, and an invoice in a row of its spreadsheet. The systems are stand-ins on this machine.
 */
import { createBridge } from "@ai-agents/crm-bridge";
import { GoogleCalendar, googleProvider, googleSheetsSink, guardedFetch, WebhookCrm, type Connections } from "@ai-agents/connectors";
import { fakeGoogleCalendar, fakeOAuth, fakeSheets } from "@ai-agents/connectors/testing";
import { Alerts, createLogger, ManualClock, seededRandom, sequentialIds, sleep } from "@ai-agents/core";
import { samples } from "@ai-agents/document-reader/testing";
import { toRows } from "@ai-agents/documents";
import { MockEmbeddings } from "@ai-agents/models";
import { brightHomeCalendar, BRIGHT_HOME, TIME_ZONE } from "@ai-agents/receptionist/bright-home";
import { openPhone } from "@ai-agents/receptionist/demo";
import { assemble, brightHome, createApp, seedDemo } from "@ai-agents/server";
import { migrate, openPglite } from "@ai-agents/storage";
import { createSupportTools } from "@ai-agents/support";
import { brightHomeOrders } from "@ai-agents/support/bright-home";
import { openBrightHome } from "@ai-agents/support/testing";

const START = "2026-07-20T15:00:00.000Z";
const SITE = "https://bright-home.test";
const PANEL = "https://panel.bright-home.test";
const CRM = "https://crm.bright-home.test/leads";
const CALENDAR = "visits@bright-home.test";
const SHEET = "invoices-of-bright-home";
const SECRET = "an-invented-secret-only-for-this-demo";

export interface Outcome {
  lead: { name: string; email: string; score: string; owner: string };
  visit: { summary: string; startsAt: string };
  rows: Record<string, unknown>[];
}

export async function runConnected(print: (line: string) => void): Promise<Outcome> {
  const clock = new ManualClock(START);
  const logger = createLogger({ level: "error", sink: () => undefined });
  const oauth = fakeOAuth();
  // What Google would accept: the first access token that the stand-in of its login hands out.
  const google = "access-1";
  const calendarServer = fakeGoogleCalendar({ [CALENDAR]: google });
  const sheetServer = fakeSheets(SHEET, google);
  const bridge = createBridge({ secret: SECRET, clock });
  const throughGuard = guardedFetch({ resolve: async () => [{ address: "93.184.216.34", family: 4 }], transport: (url, init) => bridge.handle(new Request(url, init)) });
  const crm = new WebhookCrm({ target: () => ({ url: CRM, notesUrl: CRM, secret: SECRET }), clock, fetch: throughGuard });

  const db = await openPglite();
  try {
    await migrate(db);
    // The destinations of documents are asked for later, when the server is already up.
    const access = (): ReturnType<Connections["session"]> => {
      const { connections } = assembly.runtime;
      if (connections === undefined) throw new Error("This server has no accounts to connect");
      return connections.session("google");
    };
    let holder = 0;
    const reader = brightHome.reader;
    if (reader === undefined) throw new Error("This business reads documents");
    const documents = reader();
    const business = { ...brightHome, tools: ({ countAttempt }: Parameters<typeof brightHome.tools>[0]) => createSupportTools({ orders: brightHomeOrders(clock), crm, countAttempt, timeZone: TIME_ZONE }) };
    const assembly = assemble({
      db,
      model: business.model(),
      expectedModel: "mock-1",
      prices: business.prices,
      embeddings: new MockEmbeddings(),
      tunings: business.tunings,
      tools: business.tools,
      documents: {
        ...documents,
        sinks: (tenantId) => [
          googleSheetsSink({
            tenantId,
            spreadsheetId: SHEET,
            sheet: "Invoices",
            access: access(),
            coordinator: assembly.runtime.storage.coordinator,
            rows: (document) => toRows([document], documents.definitions),
            clock,
            token: () => `sheet-${++holder}`,
            sleep: (ms) => sleep(ms),
            fetch: sheetServer.fetch,
          }),
        ],
      },
      connections: { providers: [googleProvider({ clientId: "demo-app", clientSecret: "demo-secret" })], redirectUri: `${PANEL}/panel/connected`, fetch: oauth.fetch },
      clock,
      ids: sequentialIds(),
      logger,
      alerts: new Alerts({ channels: [], logger }),
      serverSecret: SECRET,
    });
    const worker = assembly.createWorker();
    const documentWorker = assembly.createDocumentWorker();
    const app = createApp(assembly.runtime);
    const { widgetKey, owner } = await seedDemo(assembly, worker, [SITE], business);
    const post = async (path: string, body: unknown, headers: Record<string, string>) =>
      app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

    print("Bright Home is an invented company. Google, the CRM and the phone are stand-ins here: nothing leaves this machine.\n");
    const login = await post("/v1/panel/login", owner, {});
    const { csrfToken } = (await login.json()) as { csrfToken: string };
    const staff = { cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "", "x-csrf-token": csrfToken };
    const { url } = (await (await post("/v1/panel/connections/start", { provider: "google" }, staff)).json()) as { url: string };
    await post("/v1/panel/connections/finish", { state: new URL(url).searchParams.get("state"), code: "demo-code" }, staff);
    print("The owner connects Google Calendar and Sheets in the panel.\n");

    print("1. A chat of the website");
    const session = (await (await post("/v1/widget/session", { key: widgetKey }, { origin: SITE })).json()) as { token: string };
    const visitor = { authorization: `Bearer ${session.token}`, origin: SITE };
    let shown = 1; // The greeting.
    const messages = ["I want a quote for a deep cleaning today, as soon as possible", "I'm Laura Gómez, 512-555-0142, laura@example.test", "yes"];
    for (const [index, text] of messages.entries()) {
      print(`   Visitor: ${text}`);
      await post("/v1/widget/messages", { id: `m${index}`, text }, visitor);
      clock.advance(assembly.runtime.settings.debounceMs);
      await worker.runDue();
      await worker.runDue();
      const chat = (await (await app.request("/v1/widget/conversation", { headers: visitor })).json()) as { messages: { author: string; text: string }[] };
      for (const message of chat.messages.slice(shown).filter(({ author }) => author !== "customer")) print(`   Agent  : ${message.text.replaceAll("\n", " ")}`);
      shown = chat.messages.length;
    }
    const [lead] = await bridge.crm.listLeads();
    const [contact] = await bridge.crm.listContacts();
    if (lead?.score === undefined || lead.ownerId === undefined || contact?.email === undefined) throw new Error("The chat left no scored lead");
    const made = { name: [contact.firstName, contact.lastName].filter(Boolean).join(" "), email: contact.email, score: lead.score, owner: lead.ownerId };
    print(`   → In the CRM: a ${made.score} lead, ${made.name}, for ${made.owner}\n`);

    print("2. A phone call");
    const calendar = new GoogleCalendar({ rules: { [BRIGHT_HOME]: brightHomeCalendar }, calendarId: () => CALENDAR, access: access(), clock, random: seededRandom(7), fetch: calendarServer.fetch });
    const knowledge = await openBrightHome();
    try {
      const phone = await openPhone({ knowledge: knowledge.knowledge, now: clock.now().toISOString(), aroundCalendar: () => calendar });
      const steps = ["I need a water heater inspection on Friday at nine.", "Yes.", "Emma Stone.", "Five one two, five five five, zero one five one.", "22 River Road.", "Yes.", "No, that's all."].map((say) => ({ say }));
      for await (const moment of phone.play({ callId: "call-1", from: "+15125550151", steps })) {
        if (moment.type === "caller" || moment.type === "agent") print(`   ${moment.type === "caller" ? "Caller" : "Agent "}: ${moment.text}`);
      }
      await phone.gateway.idle();
    } finally {
      await knowledge.close();
    }
    const [booking] = await calendar.findBookings(BRIGHT_HOME, { phone: "+15125550151" });
    if (booking === undefined) throw new Error("The call booked nothing");
    const visit = { summary: `${booking.service} for ${booking.customerName}`, startsAt: booking.startsAt };
    print(`   → In Google Calendar: ${visit.summary}, ${new Date(visit.startsAt).toLocaleString("en-US", { timeZone: TIME_ZONE, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })}\n`);

    print("3. A supplier's invoice arrives");
    const files = (samples().find(({ name }) => name === "invoice-acme")?.files ?? []).map(({ name, content }) => ({ name, content: Buffer.from(content).toString("base64") }));
    await post("/v1/documents", { files }, staff);
    await documentWorker?.runDue();
    const [header = [], ...values] = sheetServer.grid("Invoices");
    const rows = values.map((row) => Object.fromEntries(header.map((column, index) => [String(column), row[index]])));
    const [first] = rows;
    if (first === undefined) throw new Error("The invoice did not reach the sheet");
    print(`   → In Google Sheets: ${rows.length} rows, one for each line of invoice ${String(first.number)} of ${String(first.supplier)}, total ${String(first.total)}`);
    return { lead: made, visit, rows };
  } finally {
    await db.close();
  }
}
