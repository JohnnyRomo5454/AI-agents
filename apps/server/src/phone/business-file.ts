/**
 * What makes the phone of one business: one file that its owner could read. Everything else is the same for all.
 * What is not written is off. Keys never go here: they are in the `.env` next to it (`keys.ts`).
 */
import { AppError } from "@ai-agents/contracts";
import { fold } from "@ai-agents/core";
import { z } from "zod";
import { readClosedDay, readHours, type WeekHours } from "./hours.ts";

/** "+16045550142": what the platforms, WhatsApp and Twilio take. */
const phone = z.string().regex(/^\+[1-9]\d{7,14}$/, 'write it with its country, as "+16045550142"');
const line = (max: number) => z.string().trim().min(1).max(max);
const unique = <T>(list: readonly T[]): boolean => new Set(list).size === list.length;

const hours = z.record(z.string(), z.string()).transform((written, context): WeekHours => {
  const read = readHours(written);
  if ("hours" in read) return read.hours;
  context.addIssue({ code: "custom", message: read.problem });
  return z.NEVER;
});
const closedDay = z.string().transform((text, context): string => {
  const read = readClosedDay(text);
  if (read !== undefined) return read;
  context.addIssue({ code: "custom", message: 'write it as "12-25", or "2026-11-26" for only that year' });
  return z.NEVER;
});
const timeZone = z.string().refine((zone) => {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
}, 'it is not a time zone. Write it as "America/Vancouver"');
/** "3:00". */
const time = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'write it as "8:00"').transform((text) => text.padStart(5, "0"));

/** How WhatsApp has the template that Meta approved. */
const template = z.strictObject({ name: z.string().regex(/^[a-z0-9_]{1,512}$/, "lower case letters, digits and underscores"), language: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/, 'write it as "es" or "en_US"') });

const lineSchema = z.strictObject({
  platform: z.enum(["retell", "vapi"]).default("retell"),
  /** The one that the assistant answers. */
  number: phone.optional(),
  /** Of the list of the platform: `npm run phone -- voices`. */
  voiceId: line(100).optional(),
  /** How much the voice changes of mood, from 0 to 2. The one of Retell is 1, and a sentence can sound happy and the next one annoyed. */
  voiceTemperature: z.number().min(0).max(2).default(0.4),
  /** The language model of the platform. Without it, the one that Retell recommends: `RETELL_MODEL`. */
  model: line(60).optional(),
  maxMinutesPerCall: z.number().min(1).max(60).default(10),
  /** Calls from the same phone in one hour. Someone who calls more than this is not answered. */
  maxCallsPerHour: z.int().min(1).max(100).default(10),
  blocked: z.array(phone).max(500).default([]),
});

const teamSchema = z.strictObject({
  /** The one of the notices and of the record of each call. */
  language: z.enum(["es", "en"]),
  /** Who takes a call that is passed, in these hours. */
  phone,
  hours,
  closedDays: z.array(closedDay).max(100).default([]),
  /** Who answers at any hour when somebody is in danger, and when the caller speaks of one of these. */
  onDuty: z.strictObject({ phone, for: z.array(line(80)).max(50).default([]) }).optional(),
});

const noticesSchema = z.strictObject({
  /** `important_calls`: only the ones that booked or changed something, or that leave something to do. */
  of: z.enum(["every_call", "important_calls"]).default("every_call"),
  telegram: z.strictObject({ chatId: z.string().regex(/^-?\d{3,20}$/, "it is a number: `npm run phone -- chats` finds it") }).optional(),
  email: z.strictObject({ to: z.array(z.email()).min(1).max(10).refine((list) => unique(list.map((one) => one.toLowerCase())), "an address is repeated"), from: line(200) }).optional(),
  whatsapp: z.strictObject({ to: z.array(phone).min(1).max(10), template }).optional(),
});

const limitSchema = z.strictObject({
  minutesPerMonth: z.number().positive().max(100_000),
  warnAt: z.number().min(0.1).max(1).default(0.8),
  /** What a minute costs, all together, to say about how much it is. When the platform says what a call cost, that is what counts. */
  usdPerMinute: z.number().min(0).max(5).default(0.13),
  /** `callsGoTo`: from there on, and until the next month, the calls go to that phone and the assistant does not answer. */
  whenReached: z.union([z.literal("keep_answering"), z.strictObject({ callsGoTo: phone })]),
});

const serviceSchema = z
  .strictObject({
    /** The name in the calendar. */
    name: line(80),
    minutes: z.int().min(5).max(24 * 60),
    /** As it goes inside a sentence, with its article: "una limpieza profunda". */
    es: line(100).optional(),
    en: line(100).optional(),
    /** Only with Cal.com: the number of its event type. */
    eventTypeId: z.int().positive().optional(),
  })
  .transform(({ es, en, ...service }) => ({ ...service, es: es ?? en ?? service.name, en: en ?? es ?? service.name }));

const visitsSchema = z.strictObject({
  /** `google`: the id of a calendar that was shared with the service account. `cal`: the services say their event type. */
  calendar: z.union([z.strictObject({ google: line(200) }), z.literal("cal")]),
  services: z.array(serviceSchema).min(1).max(30),
  /** When a visit can happen. Without it, in the hours of the team. */
  hours: hours.optional(),
  /** No visit starts before or after these. */
  firstStart: time.optional(),
  lastStart: time.optional(),
  marginMinutes: z.int().min(0).max(240).default(30),
  stepMinutes: z.int().min(5).max(240).default(30),
  noticeHours: z.number().min(0).max(240).default(3),
  daysAhead: z.int().min(1).max(365).default(60),
  /** To move or cancel with less time than this costs a fee, and it is said before doing it. */
  lateChange: z.strictObject({ hours: z.number().positive().max(240), es: line(60).optional(), en: line(60).optional() }).optional(),
});

const textsSchema = z.strictObject({
  /** `sms`: a number of Twilio, or a messaging service. `whatsapp`: one approved template for each text. */
  by: z.union([
    z.strictObject({ sms: z.union([phone, z.string().regex(/^MG[0-9a-f]{32}$/)]) }),
    z.strictObject({ whatsapp: z.strictObject({ missedCall: template.optional(), reminder: template.optional(), review: template.optional() }) }),
  ]),
  /** They called and hung up before saying what they needed. */
  missedCall: z.literal(true).optional(),
  reminder: z.strictObject({ hoursBefore: z.number().min(1).max(168).default(24) }).optional(),
  /** To everybody who had a visit, whatever they thought of it: asking only the happy ones is against the rules of Google. */
  review: z.strictObject({ hoursAfter: z.number().min(0).max(168).default(3), link: z.url({ protocol: /^https$/ }) }).optional(),
});

/** Whoever calls knows from the start that they do not talk to a person. */
const greeting = line(200).refine((text) => /asistente|assistant|\b(IA|AI)\b|inteligencia artificial|artificial intelligence/i.test(text), "it has to say that it is an assistant, or an AI");

const schema = z
  .strictObject({
    /** For whoever opens the file. Nobody reads it. */
    $help: z.string().optional(),
    name: line(80),
    /** One sentence about what it does. */
    about: line(300),
    /** The first one is how the phone is answered. */
    languages: z.array(z.enum(["es", "en"])).min(1).refine(unique, "a language is repeated"),
    /** How the phone is answered, instead of "thank you for calling" and the name. That the call is recorded is always said after it. */
    greets: z.strictObject({ es: greeting.optional(), en: greeting.optional() }).optional(),
    timeZone,
    /** No longer changes anything: the calls are recorded and the assistant always says so. Kept so that older files are still read. */
    isRecorded: z.boolean().optional(),
    /** What the assistant knows, one thing each. What is not here, it says that it does not know. */
    knows: z.array(line(400)).max(120).default([]),
    rules: z.array(line(400)).max(40).default([]),
    tone: line(200).optional(),
    line: lineSchema,
    team: teamSchema,
    notices: noticesSchema,
    limit: limitSchema.optional(),
    visits: visitsSchema.optional(),
    texts: textsSchema.optional(),
    /** One row for each call. */
    sheet: z.strictObject({ id: z.string().regex(/^[\w-]{20,100}$/, "it is the part of the address of the sheet between /d/ and /edit"), tab: line(100) }).optional(),
    crm: z.strictObject({ url: z.url({ protocol: /^https$/ }), notesUrl: z.url({ protocol: /^https$/ }).optional() }).optional(),
    weeklySummary: z.strictObject({ day: z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]).default("mon"), at: time.default("08:00") }).optional(),
  })
  .superRefine((file, context) => {
    const wrong = (path: (string | number)[], message: string): void => void context.addIssue({ code: "custom", path, message });
    const { line: own, team, limit, visits, texts, notices } = file;
    // A call that is passed to the number that passed it comes back forever.
    const loops = "it is the number that the assistant answers, so the call would come back. Write another phone";
    if (own.number !== undefined) {
      if (team.phone === own.number) wrong(["team", "phone"], loops);
      if (team.onDuty?.phone === own.number) wrong(["team", "onDuty", "phone"], loops);
      if (typeof limit?.whenReached === "object" && limit.whenReached.callsGoTo === own.number) wrong(["limit", "whenReached", "callsGoTo"], loops);
    }
    if (typeof limit?.whenReached === "object") {
      if (own.platform !== "retell") wrong(["limit", "whenReached"], 'only Retell can pass the calls by itself. With another platform write "keep_answering", and put a limit in its console');
      else if (own.number === undefined) wrong(["line", "number"], "it is needed to pass the calls when the limit is reached");
    }
    if (notices.telegram === undefined && notices.email === undefined && notices.whatsapp === undefined) wrong(["notices"], "write at least one: telegram, email or whatsapp. Otherwise nobody knows who called");
    if (visits !== undefined) {
      if (!unique(visits.services.map(({ name }) => fold(name).trim()))) wrong(["visits", "services"], "two services have the same name, or one that only changes in capitals or accents: nobody could tell them apart");
      if (visits.calendar === "cal") for (const [index, { eventTypeId }] of visits.services.entries()) if (eventTypeId === undefined) wrong(["visits", "services", index, "eventTypeId"], "Cal.com needs it");
      if (visits.firstStart !== undefined && visits.lastStart !== undefined && visits.firstStart > visits.lastStart) wrong(["visits", "lastStart"], "it is before the first one");
    }
    if (texts !== undefined) {
      const { by, missedCall, reminder, review } = texts;
      if (missedCall === undefined && reminder === undefined && review === undefined) wrong(["texts"], "write at least one: missedCall, reminder or review. Without any, leave texts out");
      if (visits === undefined && (reminder !== undefined || review !== undefined)) wrong(["texts"], "a reminder and a review need visits: without a calendar nobody knows when they are");
      if ("whatsapp" in by) for (const kind of ["missedCall", "reminder", "review"] as const) if (texts[kind] !== undefined && by.whatsapp[kind] === undefined) wrong(["texts", "by", "whatsapp", kind], "WhatsApp needs the template that Meta approved");
    }
  });

export type BusinessFile = z.output<typeof schema>;
export type WrittenBusiness = z.input<typeof schema>;

const where = (path: readonly PropertyKey[]): string => path.reduce<string>((text, part) => (typeof part === "number" ? `${text}[${part + 1}]` : text === "" ? String(part) : `${text}.${String(part)}`), "") || "the file";

/** Everything that is wrong, at once, with the name that it has in the file. */
export function readBusinessFile(text: string): { business: BusinessFile } | { problems: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    // Node says at which line and column.
    return { problems: [`It is not valid JSON: ${error instanceof Error ? error.message : "it cannot be read"}. Often it is a comma that is missing, or one too many before a "}"`] };
  }
  const read = schema.safeParse(value);
  if (read.success) return { business: read.data };
  const problems = read.error.issues.flatMap((issue): string[] => {
    if (issue.code === "unrecognized_keys") return issue.keys.map((key) => `${where([...issue.path, key])}: there is no such thing. Look at how it is written`);
    if (issue.code === "invalid_type" && issue.message.includes("received undefined")) return [`${where(issue.path)}: it is missing`];
    if (issue.code === "invalid_union") return [`${where(issue.path)}: it is not written as it should. Look at the example`];
    return [`${where(issue.path)}: ${issue.message}`];
  });
  return { problems: [...new Set(problems)] };
}

export function mustReadBusinessFile(text: string, name: string): BusinessFile {
  const read = readBusinessFile(text);
  if ("business" in read) return read.business;
  throw new AppError("invalid_input", `The file of ${name} has something wrong:\n${read.problems.map((problem) => `  - ${problem}`).join("\n")}`);
}
