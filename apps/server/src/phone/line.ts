/** The phone of one business, put together from its file: who answers, what it can do, and who is told. */
import { AgentEngine, buildSystemPrompt, ToolRegistry, type EngineDeps } from "@ai-agents/agent-engine";
import { EmailMessenger, readSms, SmsMessenger, TelegramMessenger, WhatsAppMessenger, type InboundSms } from "@ai-agents/channels";
import { CalCalendar, googleSheet, GoogleCalendar, MemoryCalendar, readServiceAccount, ServiceAccount, WebhookCrm, type AccessSession, type CalendarRules, type Fetch, type SheetTable } from "@ai-agents/connectors";
import type { AgentBlueprint, CalendarPort, CallRecord, Clock, CrmPort, Guards, Messenger, RawRequest, TenantId, Tool, VoicePlatform } from "@ai-agents/contracts";
import { fold, phrasePattern, sleep, systemRandom, toLocal, type Logger, type Random } from "@ai-agents/core";
import { CALL_TOOLS, createCallTools, createReceptionistBlueprint, createReceptionistChatBlueprint, createReceptionistVoice, createVisitTools, VISIT_TOOLS, type Service } from "@ai-agents/receptionist";
import type { PostgresStorage, TextKind } from "@ai-agents/storage";
import { RetellVoice, VapiVoice, VoiceGateway, type CallFacts } from "@ai-agents/voice";
import type { BusinessFile } from "./business-file.ts";
import type { BusinessFolder } from "./folder.ts";
import { isOpen, writtenHours } from "./hours.ts";
import { GOOGLE_FILE, keyOf, type Keys } from "./keys.ts";
import { RetellApi } from "./retell-api.ts";

/** Every tool that the phone of a business can have. */
export const PHONE_TOOLS: readonly string[] = [...VISIT_TOOLS, ...CALL_TOOLS];

export type Provider = "telegram" | "email" | "whatsapp" | "sms" | "google" | "cal" | "crm" | "retell";

/**
 * Everything outside, replaced: to try the phone of a business before it has any account. The calendar is an empty one
 * that lasts as long as the trial, and what would be written to somebody comes here.
 */
export interface Stage {
  /** The key that signs the calls of the trial. */
  signingKey: string;
  messenger: (name: Messenger["name"]) => Messenger;
  sheet: SheetTable;
}

export interface LineDeps {
  storage: PostgresStorage;
  guards: Guards;
  clock: Clock;
  logger: Logger;
  prices: EngineDeps["prices"];
  expectedModel: string;
  countAttempt: (tenantId: TenantId, key: string, windowMs: number) => Promise<number>;
  /** Names who has a sheet while it writes. */
  token: () => string;
  random?: Random;
  /** Only in a trial. */
  stage?: Stage;
  /** Stand-ins for the services outside. */
  fetch?: Partial<Record<Provider, typeof fetch>>;
  wait?: (ms: number) => Promise<void>;
  /** The model that answers who writes. Without it, the business has no written assistant. */
  chatModel?: EngineDeps["model"];
}

/** Something that the written assistant did and the team has to know. */
export interface ChatDone {
  tool: string;
  input: unknown;
  output: unknown;
  conversationId: string;
  /** The same action again gives the same one. */
  key: string;
}

/** One place where the team reads its notices. */
export interface Destination {
  messenger: Messenger;
  to: string;
}

export interface PhoneLine {
  readonly tenantId: TenantId;
  readonly file: BusinessFile;
  readonly platform: VoicePlatform;
  readonly blueprint: AgentBlueprint;
  readonly gateway: VoiceGateway;
  readonly team: readonly Destination[];
  readonly calendar?: CalendarPort;
  /** Who answers the written messages, with the same calendar as the calls. */
  readonly chat?: { engine: AgentEngine; tools: ToolRegistry };
  /** Who writes each text to a customer. Absent: that text is off. */
  readonly texts: Readonly<Partial<Record<TextKind, Messenger>>>;
  /** What a customer answers to a text, once it is proved that Twilio sends it. `url` is the address that it called. */
  readonly readText?: (request: RawRequest, url: string) => InboundSms;
  readonly sheet?: SheetTable;
  readonly crm?: CrmPort;
  /** Passes the calls of the line to another phone, when the platform can do it. */
  readonly passCallsTo?: (phone: string | null) => Promise<void>;
  /** What to create in the platform, with the address of this server. */
  readonly exported: (webhookUrl: string) => unknown;
}

/** The call is the lead: it is in the panel, with who called and what they need. */
export const inboxCrm: CrmPort = {
  name: "inbox",
  createLead: async (_, { conversationId }) => ({ externalId: conversationId }),
  addNote: async () => undefined,
};

/** The one that Retell recommends for calls. Written here, a line never depends on the one that the account had. */
export const RETELL_MODEL = "tell-1";

const LOCALE = { es: "es-419", en: "en-US" } as const;

const servicesOf = ({ visits }: BusinessFile): Service[] => (visits?.services ?? []).map(({ name, minutes, es, en }) => ({ id: name, minutes, name: { es, en } }));

export function calendarRules({ timeZone, team, visits }: BusinessFile): CalendarRules | undefined {
  if (visits === undefined) return undefined;
  const { services, hours = team.hours, firstStart, lastStart, marginMinutes, stepMinutes, noticeHours, daysAhead } = visits;
  return {
    timeZone,
    services: Object.fromEntries(services.map(({ name, minutes }) => [name, minutes])),
    hours,
    specialDays: Object.fromEntries(team.closedDays.map((day) => [day, []])),
    ...(firstStart === undefined ? {} : { firstStart }),
    ...(lastStart === undefined ? {} : { lastStart }),
    marginMinutes,
    stepMinutes,
    noticeMinutes: noticeHours * 60,
    horizonDays: daysAhead,
  };
}

/** The first and the last hour at which a visit can start: "at three" is in the afternoon because of them. */
function startsBetween({ team, visits }: BusinessFile): { from: string; to: string } {
  const open = Object.values(visits?.hours ?? team.hours).flatMap((ranges) => ranges ?? []);
  const from = visits?.firstStart ?? open.map((one) => one.from).sort()[0] ?? "00:00";
  const to = visits?.lastStart ?? open.map((one) => one.to).sort().at(-1) ?? "24:00";
  return { from, to };
}

const CLOSED = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const closedDay = (day: string): string => (day.startsWith("*") ? `every ${CLOSED.format(new Date(`2024${day.slice(1)}T00:00:00Z`))}` : `${CLOSED.format(new Date(`${day}T00:00:00Z`))}, ${day.slice(0, 4)}`);

/** What everybody asks, taken from the rest of the file so that it is written once. */
function factsOf({ team, visits, timeZone, knows }: BusinessFile): string[] {
  return [
    `Somebody of the team answers: ${writtenHours(team.hours, "en")} (time of ${timeZone}).`,
    ...(team.closedDays.length === 0 ? [] : [`It is closed on: ${team.closedDays.map(closedDay).join("; ")}.`]),
    ...(visits === undefined ? [] : [`What can be booked: ${visits.services.map(({ en, minutes }) => `${en} (${minutes} minutes)`).join("; ")}.`]),
    ...knows,
  ];
}

/** How long the voice platform keeps the audio and the text of a call. Without it, it keeps them for good. */
const PLATFORM_KEEP_DAYS = 30;

const urgentRule = (urgent: readonly string[]): string[] => (urgent.length === 0 ? [] : [`These are urgent at any hour: ${urgent.join("; ")}. Then ask for the address and a phone, take the message as urgent, and use request_human right after.`]);

export function chatBlueprintOf(file: BusinessFile): Omit<AgentBlueprint, "tenantId" | "version"> {
  const { name, about, languages, rules, tone, team, visits } = file;
  return createReceptionistChatBlueprint({
    name,
    about,
    languages,
    facts: factsOf(file),
    books: visits !== undefined,
    rules: [...urgentRule(team.onDuty?.for ?? []), ...rules],
    ...(tone === undefined ? {} : { tone }),
  });
}

export function blueprintOf(file: BusinessFile): Omit<AgentBlueprint, "tenantId" | "version"> {
  const { name, about, languages, rules, tone, team, visits } = file;
  const urgent = team.onDuty?.for ?? [];
  return createReceptionistBlueprint({
    name,
    about,
    languages,
    collections: [],
    facts: factsOf(file),
    books: visits !== undefined,
    rules: [
      ...(urgent.length === 0 ? [] : [`These are urgent at any hour: ${urgent.join("; ")}. Then ask for the address and a phone, take the message as urgent, and use request_human right after. It knows who is on duty.`]),
      ...rules,
    ],
    ...(tone === undefined ? {} : { tone }),
    // The voice platform records the calls, so every caller is told.
    isRecorded: true,
    greetsInBoth: languages.length > 1,
  });
}

/** Whether they spoke of something that this business attends at any hour. Whole words, whatever the accents. */
export function isUrgentFor(topics: readonly string[]): ((said: string) => boolean) | undefined {
  if (topics.length === 0) return undefined;
  const patterns = topics.map((topic) => phrasePattern(topic));
  return (said) => {
    const folded = fold(said);
    return patterns.some((pattern) => folded.search(pattern) >= 0);
  };
}

/** `isWritten`: for the chat. The reminders by text are only offered to who calls. */
function toolsOf(file: BusinessFile, { clock, countAttempt }: LineDeps, calendar: CalendarPort | undefined, isWritten = false): Tool[] {
  const { visits, timeZone, texts, team } = file;
  const late = visits?.lateChange;
  return [
    ...(calendar === undefined
      ? []
      : createVisitTools({
          calendar,
          clock,
          countAttempt,
          timeZone,
          services: servicesOf(file),
          startsBetween: startsBetween(file),
          sendsTexts: !isWritten && (texts?.reminder !== undefined || texts?.review !== undefined),
          ...(late === undefined ? {} : { lateChange: { hours: late.hours, fee: { es: late.es ?? late.en ?? "", en: late.en ?? late.es ?? "" } } }),
        })),
    ...createCallTools({ crm: inboxCrm, teamLanguage: team.language }),
  ];
}

/** Where the notices go. It asks only for the keys of those places. */
export function teamOf({ notices }: BusinessFile, keys: Keys, { clock, stage, fetch: fake = {}, wait }: Pick<LineDeps, "clock" | "stage" | "fetch" | "wait">): Destination[] {
  const { telegram, email, whatsapp } = notices;
  if (stage !== undefined) {
    const all = (name: Messenger["name"], to: readonly string[] = []): Destination[] => to.map((one) => ({ messenger: stage.messenger(name), to: one }));
    return [...all("telegram", telegram === undefined ? [] : [telegram.chatId]), ...all("email", email?.to), ...all("whatsapp", whatsapp?.to)];
  }
  const using = (provider: Provider) => ({ clock, ...(fake[provider] === undefined ? {} : { fetch: fake[provider] }) });
  const found: Destination[] = [];
  if (telegram !== undefined) found.push({ messenger: new TelegramMessenger({ botToken: keyOf(keys, "TELEGRAM_BOT_TOKEN"), ...using("telegram"), ...(wait === undefined ? {} : { wait }) }), to: telegram.chatId });
  if (email !== undefined) {
    const messenger = new EmailMessenger({ apiKey: keyOf(keys, "RESEND_API_KEY"), from: email.from, ...using("email") });
    found.push(...email.to.map((to) => ({ messenger, to })));
  }
  if (whatsapp !== undefined) {
    const messenger = new WhatsAppMessenger({ accessToken: keyOf(keys, "WHATSAPP_ACCESS_TOKEN"), phoneNumberId: keyOf(keys, "WHATSAPP_PHONE_NUMBER_ID"), template: whatsapp.template, ...using("whatsapp") });
    found.push(...whatsapp.to.map((to) => ({ messenger, to })));
  }
  return found;
}

function textsOf({ texts }: BusinessFile, keys: Keys, { clock, stage, fetch: fake = {} }: LineDeps): PhoneLine["texts"] {
  if (texts === undefined) return {};
  const { by } = texts;
  const every = stage?.messenger("sms" in by ? "sms" : "whatsapp");
  const sms = every !== undefined ? every : "sms" in by ? new SmsMessenger({ accountSid: keyOf(keys, "TWILIO_ACCOUNT_SID"), authToken: keyOf(keys, "TWILIO_AUTH_TOKEN"), from: by.sms, clock, ...(fake.sms === undefined ? {} : { fetch: fake.sms }) }) : undefined;
  const of = (kind: "missedCall" | "reminder" | "review"): Messenger | undefined => {
    if (texts[kind] === undefined || sms !== undefined) return texts[kind] === undefined ? undefined : sms;
    const template = "whatsapp" in by ? by.whatsapp[kind] : undefined;
    return template === undefined
      ? undefined
      : new WhatsAppMessenger({ accessToken: keyOf(keys, "WHATSAPP_ACCESS_TOKEN"), phoneNumberId: keyOf(keys, "WHATSAPP_PHONE_NUMBER_ID"), template, clock, ...(fake.whatsapp === undefined ? {} : { fetch: fake.whatsapp }) });
  };
  const [missed, reminder, review] = [of("missedCall"), of("reminder"), of("review")];
  return { ...(missed === undefined ? {} : { missed_call: missed }), ...(reminder === undefined ? {} : { reminder }), ...(review === undefined ? {} : { review }) };
}

/** What the business does with its calls. */
export interface LineEvents {
  callStarted: (line: PhoneLine) => Promise<void>;
  afterCall: (line: PhoneLine, call: CallRecord, facts: CallFacts) => Promise<void>;
  chatDid?: (line: PhoneLine, done: ChatDone) => Promise<void>;
}

const TOLD_OF_A_CHAT: readonly string[] = ["book_visit", "change_visit", "cancel_visit", "take_message"];

const asFetch = (one: typeof fetch | undefined): { fetch?: Fetch } => (one === undefined ? {} : { fetch: one });

/** `blueprint` is the one that was saved: each call says which version answered it. */
export function openLine({ id, file, keys }: BusinessFolder, blueprint: AgentBlueprint, deps: LineDeps, { callStarted, afterCall, chatDid }: LineEvents): PhoneLine {
  const tenantId = id as TenantId;
  const { storage, guards, clock, logger, prices, expectedModel, token, random = systemRandom, stage, fetch: fake = {} } = deps;
  const { line: own, team, visits, name, timeZone, languages } = file;
  const { coordinator } = storage;

  const google: AccessSession | undefined = stage !== undefined || keys[GOOGLE_FILE] === undefined ? undefined : new ServiceAccount({ key: readServiceAccount(keys[GOOGLE_FILE]), clock, ...asFetch(fake.google) });
  const rules = calendarRules(file);
  let calendar: CalendarPort | undefined;
  if (visits !== undefined && rules !== undefined) {
    const shared = { rules: { [tenantId]: rules }, clock, random };
    if (stage !== undefined) calendar = new MemoryCalendar(shared);
    else if (visits.calendar === "cal") {
      const eventTypes = Object.fromEntries(visits.services.flatMap(({ name: service, eventTypeId }) => (eventTypeId === undefined ? [] : [[service, eventTypeId]])));
      calendar = new CalCalendar({ ...shared, eventTypes: () => eventTypes, access: { use: (_, work) => work(keyOf(keys, "CAL_API_KEY")) }, coordinator, ...asFetch(fake.cal) });
    } else if (google !== undefined) {
      const { google: calendarId } = visits.calendar;
      calendar = new GoogleCalendar({ ...shared, calendarId: () => calendarId, access: google, ...asFetch(fake.google) });
    }
  }

  const tools = toolsOf(file, deps, calendar);
  const engine = new AgentEngine({
    model: { name: "none", stream: () => { throw new Error("In a call, the model is the one of the platform"); } },
    guards,
    tools: new ToolRegistry(tools),
    prices,
    expectedModel,
    clock,
    logger,
    approvals: storage.approvals,
    ledger: storage.ledger,
    reserveBudget: storage.reserveBudget,
    trace: storage.trace,
  });

  let chat: PhoneLine["chat"];
  if (deps.chatModel !== undefined) {
    const told = toolsOf(file, deps, calendar, true).map((tool): Tool => {
      if (chatDid === undefined || !TOLD_OF_A_CHAT.includes(tool.name)) return tool;
      return {
        ...tool,
        run: async (input, context) => {
          const output = await tool.run(input, context);
          if ((output as { done?: boolean }).done !== false) {
            // What was done stays done: a notice that cannot be written down is not a reason to say that it failed.
            await chatDid(line, { tool: tool.name, input, output, conversationId: context.conversationId, key: context.idempotencyKey }).catch((error: unknown) =>
              logger.error("The team was not told of something that a chat did", { tenantId, conversationId: context.conversationId, error }),
            );
          }
          return output;
        },
      };
    });
    const registry = new ToolRegistry(told);
    chat = {
      tools: registry,
      engine: new AgentEngine({
        model: deps.chatModel,
        guards,
        tools: registry,
        prices,
        expectedModel,
        clock,
        logger,
        approvals: storage.approvals,
        ledger: storage.ledger,
        reserveBudget: storage.reserveBudget,
        trace: storage.trace,
      }),
    };
  }

  const transfers = { transfer_to_team: team.phone, ...(team.onDuty === undefined || team.onDuty.phone === team.phone ? {} : { transfer_to_on_duty: team.onDuty.phone }) };
  const retell = own.platform === "retell" ? { apiKey: stage?.signingKey ?? keyOf(keys, "RETELL_API_KEY") } : undefined;
  const platform: VoicePlatform =
    retell !== undefined
      ? new RetellVoice({
          ...retell,
          transfers,
          clock,
          language: languages.map((language) => LOCALE[language]),
          ...(own.voiceId === undefined ? {} : { voiceId: own.voiceId }),
          voiceTemperature: own.voiceTemperature,
          agent: { name, timeZone, maxMinutes: own.maxMinutesPerCall, keywords: [name, ...servicesOf(file).map(({ id: service }) => service)], model: own.model ?? RETELL_MODEL, keepDays: PLATFORM_KEEP_DAYS },
        })
      : new VapiVoice({ auth: { sharedSecret: stage?.signingKey ?? keyOf(keys, "VAPI_SECRET") }, transfers, clock, assistantName: name, timeZone, maxMinutes: own.maxMinutesPerCall });

  const alsoFor = isUrgentFor(team.onDuty?.for ?? []);
  const { sheet, crm } = file;
  const { number } = own;
  const table = sheet === undefined ? undefined : (stage?.sheet ?? (google === undefined ? undefined : googleSheet({ tenantId, spreadsheetId: sheet.id, sheet: sheet.tab, keyColumn: "ID", access: google, coordinator, clock, token, sleep: (ms) => sleep(ms), ...asFetch(fake.google) })));
  const line: PhoneLine = {
    tenantId,
    file,
    platform,
    blueprint,
    team: teamOf(file, keys, deps),
    texts: textsOf(file, keys, deps),
    ...(calendar === undefined ? {} : { calendar }),
    ...(chat === undefined ? {} : { chat }),
    ...(file.texts === undefined || stage !== undefined || !("sms" in file.texts.by) ? {} : { readText: (request, url) => readSms(request, { authToken: keyOf(keys, "TWILIO_AUTH_TOKEN"), url }) }),
    ...(table === undefined ? {} : { sheet: table }),
    ...(crm === undefined || stage !== undefined ? {} : { crm: new WebhookCrm({ target: () => ({ url: crm.url, secret: keyOf(keys, "CRM_WEBHOOK_SECRET"), ...(crm.notesUrl === undefined ? {} : { notesUrl: crm.notesUrl }) }), clock, ...asFetch(fake.crm) }) }),
    ...(stage !== undefined ? { passCallsTo: async () => undefined } : retell === undefined || number === undefined ? {} : { passCallsTo: (to) => new RetellApi({ ...retell, ...asFetch(fake.retell) }).passCallsTo(number, to) }),
    exported: (webhookUrl) => platform.exportAssistant({ systemPrompt: buildSystemPrompt(blueprint), greeting: blueprint.greeting[blueprint.languages[0] ?? "en"], tools: engine.actionsOf(blueprint), webhookUrl }),
    gateway: new VoiceGateway({
      tenantId,
      blueprint,
      runner: engine,
      store: storage.calls,
      crm: inboxCrm,
      guards,
      clock,
      logger,
      tools: createReceptionistVoice({ services: servicesOf(file), today: () => toLocal(clock.now(), timeZone).date }),
      desk: { phone: team.phone, isOpen: (now) => isOpen({ timeZone, hours: team.hours, closedDays: team.closedDays }, now) },
      ...(team.onDuty === undefined ? {} : { onDuty: { phone: team.onDuty.phone, ...(alsoFor === undefined ? {} : { alsoFor }) } }),
      messageTools: ["take_message"],
      teamLanguage: team.language,
      callStarted: () => callStarted(line),
      afterCall: (call, facts) => afterCall(line, call, facts),
    }),
  };
  return line;
}
