/**
 * What the phone of a business does by itself once a call ended. Each thing is a job of its own: it is tried again by
 * itself, and one that fails never makes another one wait.
 */
import { AppError, type Booking, type CallRecord, type CallReport, type Clock, type Conversation, type Job, type Language, type Messenger, type NewJob, type TenantStore } from "@ai-agents/contracts";
import { maskPhone, toAppError, toLocal, type Alerts, type Logger } from "@ai-agents/core";
import type { InboundSms } from "@ai-agents/channels";
import type { MayText, VisitResult } from "@ai-agents/receptionist";
import { isPermanent, type PostgresJobWorker, type PostgresStorage, type ServerStore, type TextKind } from "@ai-agents/storage";
import { leadOf, type CallFacts } from "@ai-agents/voice";
import { z } from "zod";
import { sha256 } from "../secrets.ts";
import { textable } from "./e164.ts";
import { isOpen } from "./hours.ts";
import type { Destination, PhoneLine } from "./line.ts";
import { dayAfter, dayBefore, momentOf, monthOf, nextWeekly } from "./when.ts";
import { callNotice, callRow, chatNotice, customerText, firstNameOf, isImportant, limitNotice, maybeRepeated, replyNotice, stoppedText, toMessage, undeliveredNotice, weekBefore, weekNotice, type CustomerWords, type Notice } from "./words.ts";

export interface PhoneRuntime {
  storage: PostgresStorage;
  clock: Clock;
  logger: Logger;
  /** For whoever runs the server. */
  alerts: Alerts;
  serverSecret: string;
  lineOf: (id: string) => PhoneLine | undefined;
  countAttempt: (tenantId: PhoneLine["tenantId"], key: string, windowMs: number) => Promise<number>;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** An action that was running when they hung up ends in this time. What is told after it is a correction. */
const NOTICE_AFTER = 15_000;
/** After it, the gateway takes nothing more of a call: what is kept outside is written once. */
const KEEP_AFTER = 130_000;
/** Time to call again by themselves. */
const MISSED_AFTER = 2 * MINUTE;
const NOTICE_ATTEMPTS = 9;
/** Of one business. More than this is somebody playing with its phone. */
const TEXTS_A_DAY = 200;
/** Nobody is asked twice in this time what they thought. */
const REVIEW_EVERY = 90 * DAY;

const JOB = {
  notice: "phone.notice",
  send: "phone.send",
  limit: "phone.limit",
  sheet: "phone.sheet",
  crm: "phone.crm",
  missedCall: "phone.missed_call",
  reminder: "phone.reminder",
  review: "phone.review",
  weekly: "phone.weekly",
} as const;

const ofCall = z.object({ callId: z.string() });
const ofNotice = ofCall.extend({ hash: z.string() });
const ofSend = z.object({ to: z.string(), message: z.object({ subject: z.string().optional(), text: z.string(), values: z.array(z.string()).optional() }) });
const ofVisit = z.object({ visit: z.string(), startsAt: z.string(), phone: z.string().optional(), email: z.string().optional() });
const ofLimit = z.object({ isStart: z.boolean().optional() });
const ofWeek = z.object({ date: z.string() });

/** The database gives back the parts of a record in another order. */
const hashOf = ({ result, reason, summary, done, nextSteps, warnings }: CallReport): string => sha256(JSON.stringify([result, reason, summary, done, nextSteps, warnings])).slice(0, 16);

const isMissed = ({ result }: CallReport): boolean => result === "no_answer" || result === "nothing";

/** The visits that a call booked or moved, with what is needed to find each one again. */
function visitsOf(call: CallRecord): { visit: string; startsAt: string; phone?: string; email?: string; agrees: boolean }[] {
  return call.requests.flatMap(({ result }) => {
    const report = result?.report;
    if (report?.status !== "done" || (report.tool !== "book_visit" && report.tool !== "change_visit")) return [];
    const { done, code, startsAt } = report.data as VisitResult;
    if (!done || code === undefined || startsAt === undefined) return [];
    const { phone, email, mayText } = report.input as MayText & { phone?: string; email?: string };
    return [{ visit: code, startsAt, ...(phone === undefined ? {} : { phone }), ...(email === undefined ? {} : { email }), agrees: report.tool === "book_visit" && mayText === true }];
  });
}

/** Can be repeated: the same call asks for the same jobs. */
export async function planAfterCall({ storage, clock }: PhoneRuntime, line: PhoneLine, call: CallRecord, { report }: CallFacts): Promise<void> {
  const { tenantId, texts } = line;
  const { callId, conversationId } = call;
  const later = (ms: number): string => new Date(clock.now().getTime() + ms).toISOString();
  const once = (type: string, afterMs: number): NewJob => ({ type, payload: { callId }, conversationId, dedupeKey: `${type}:${callId}`, runAt: later(afterMs) });

  const hash = hashOf(report);
  const jobs: NewJob[] = [{ ...once(JOB.notice, NOTICE_AFTER), payload: { callId, hash }, dedupeKey: `${JOB.notice}:${callId}:${hash}` }, once(JOB.limit, 0)];
  if (line.sheet !== undefined) jobs.push(once(JOB.sheet, KEEP_AFTER));
  if (line.crm !== undefined) jobs.push(once(JOB.crm, KEEP_AFTER));
  if (texts.missed_call !== undefined && isMissed(report)) jobs.push(once(JOB.missedCall, MISSED_AFTER));

  const visits = visitsOf(call);
  await storage.forServer(tenantId, async (store, server) => {
    for (const { agrees, ...visit } of visits) {
      if (agrees) await server.phone.agreeToTexts(visit.visit, conversationId);
      // Also without that yes: when it was moved, they may have said it in another call. Without any, its jobs do nothing.
      await planTexts(store, line, visit, conversationId, clock.now());
    }
    for (const job of jobs) await store.jobs.enqueue(job);
  });
}

type Visit = z.infer<typeof ofVisit>;

/** The texts about a visit that starts at that time. When it moves, the ones of the new time are other jobs. */
async function planTexts(store: TenantStore, { file: { texts, timeZone } }: PhoneLine, visit: Visit, conversationId: string, now: Date): Promise<void> {
  const start = Date.parse(visit.startsAt);
  const plan = (type: string, at: Date): Promise<unknown> => store.jobs.enqueue({ type, payload: visit, conversationId, dedupeKey: `${type}:${visit.visit}:${start}`, runAt: at.toISOString() });
  if (texts?.reminder !== undefined) {
    const at = dayBefore(new Date(start - texts.reminder.hoursBefore * HOUR), timeZone);
    // A visit for so soon that they have just heard its day needs no reminder.
    if (at > now) await plan(JOB.reminder, at);
  }
  // How long it takes is in the calendar: it is looked at when the time comes.
  if (texts?.review !== undefined) await plan(JOB.review, dayAfter(new Date(start + texts.review.hoursAfter * HOUR), timeZone));
}

/** How a notice waits for its business. It is looked for by these words. */
const AWAY = "The folder of this business was taken away with a call that nobody was told about. It is in its panel, and it is sent if the folder comes back in the next 30 days";

/** What every business has to have waiting, whatever happens with its calls. For every start. */
export async function planRegular({ storage, clock, logger }: PhoneRuntime, line: PhoneLine): Promise<void> {
  const { tenantId, file } = line;
  const now = clock.now();
  const woken = await storage.forServer(tenantId, (_, { phone }) => phone.wakeUp([JOB.notice, JOB.send], AWAY));
  if (woken > 0) logger.child("phone", { tenantId }).info("The business is back: the notices that waited for it are sent now", { notices: woken });
  await storage.forTenant(tenantId, async (store) => {
    // The limit may have been changed in the file, or taken away.
    await store.jobs.enqueue({ type: JOB.limit, payload: { isStart: true } });
    if (file.weeklySummary !== undefined) await planWeek(store, line, now);
  });
}

async function planWeek(store: TenantStore, { file }: PhoneLine, now: Date): Promise<void> {
  if (file.weeklySummary === undefined) return;
  const { day, at } = file.weeklySummary;
  const { date, moment } = nextWeekly(now, day, at, file.timeZone);
  await store.jobs.enqueue({ type: JOB.weekly, payload: { date }, dedupeKey: `${JOB.weekly}:${date}`, runAt: moment.toISOString() });
}

// ---------------------------------------------------------------- telling the team

export const destinationKey = ({ messenger, to }: Destination): string => `${messenger.name}:${to}`;

/** One job for each place: that one of them fails is no reason to tell the others twice. */
async function tell(store: TenantStore, { file, team }: PhoneLine, notice: Notice, key: string, conversationId?: string): Promise<void> {
  const message = toMessage(notice, file.team.language, file.name);
  for (const one of team) {
    const to = destinationKey(one);
    await store.jobs.enqueue({
      type: JOB.send,
      payload: { to, message },
      ...(conversationId === undefined ? {} : { conversationId }),
      dedupeKey: `${JOB.send}:${key}:${to}`,
      // A correction never arrives before what it corrects.
      concurrencyKey: `${JOB.send}:${conversationId ?? key}:${to}`,
      maxAttempts: NOTICE_ATTEMPTS,
    });
  }
}

const PLACES: Readonly<Record<string, string>> = { telegram: "Telegram", email: "email", whatsapp: "WhatsApp" };

const chatResult = z.object({
  done: z.boolean().optional(),
  taken: z.boolean().optional(),
  code: z.string().optional(),
  service: z.string().optional(),
  startsAt: z.string().optional(),
});

/** Queue in the transaction that saves the answer. A retry reads the action ledger without running the tools again. */
export async function queueChatNotices(store: TenantStore, server: ServerStore, line: PhoneLine, conversation: Conversation, runId: string, handoff?: string): Promise<void> {
  const { id, channel, customer } = conversation;
  const contact = channel === "whatsapp" ? { phone: `+${customer.channelUserId}` } : {};
  for (const { key, tool, input, outcome } of await server.inbox.actionsOfRun(id, runId)) {
    if (!outcome.ok || !["book_visit", "change_visit", "cancel_visit", "take_message"].includes(tool)) continue;
    const output = chatResult.parse(JSON.parse(outcome.content));
    if (tool === "take_message" ? output.taken !== true : output.done !== true) continue;
    // Two approvals can return the same booking. Only a move can happen repeatedly to the same visit.
    const once = output.code !== undefined && (tool === "book_visit" || tool === "cancel_visit") ? `${tool}:${output.code}` : key;
    const details = tool === "take_message" ? { ...contact, ...(input as object) } : input;
    await tell(store, line, chatNotice({ tool, input: details, output }, line.file), `chat:${once}`, id);
  }
  if (handoff !== undefined) {
    const notice = chatNotice({ tool: "request_human", input: contact, output: { summary: handoff } }, line.file);
    await tell(store, line, notice, `chat:handoff:${runId}`, id);
  }
}

async function noticeOfCall({ storage }: PhoneRuntime, line: PhoneLine, { payload }: Job): Promise<void> {
  const { callId, hash } = ofNotice.parse(payload);
  const { file } = line;
  const record = await line.gateway.recordOf(callId);
  // It changed meanwhile: another job tells it as it is now.
  if (record === null || hashOf(record.facts.report) !== hash) return;
  const { call, facts } = record;
  if (file.notices.of === "important_calls" && !isImportant(facts.report)) return;
  await storage.forServer(line.tenantId, async (store, server) => {
    const told = await server.phone.tell(callId, hash);
    if (told === "same") return;
    await tell(store, line, callNotice(call, facts, { language: file.team.language, timeZone: file.timeZone, isCorrection: told === "again" }), `${callId}:${hash}`, call.conversationId);
  });
}

async function sendNotice({ storage, clock }: PhoneRuntime, line: PhoneLine, job: Job): Promise<void> {
  const { payload, dedupeKey, id, attempt, maxAttempts = 1, conversationId, concurrencyKey } = job;
  const { to, message } = ofSend.parse(payload);
  const { tenantId, team, file } = line;
  const destination = team.find((one) => destinationKey(one) === to);
  if (destination === undefined) {
    // It was taken out of the file, maybe for another one. Whoever reads the notices now gets it, unless they already did.
    if (dedupeKey?.endsWith(`:${to}`) !== true) return;
    const key = dedupeKey.slice(0, -to.length);
    await storage.forTenant(tenantId, async (store) => {
      for (const one of team) {
        const other = destinationKey(one);
        await store.jobs.enqueue({ type: JOB.send, payload: { to: other, message }, ...(conversationId === undefined ? {} : { conversationId }), dedupeKey: `${key}${other}`, ...(concurrencyKey === undefined ? {} : { concurrencyKey: `${concurrencyKey.slice(0, -to.length)}${other}` }), maxAttempts: NOTICE_ATTEMPTS });
      }
    });
    return;
  }
  // When nobody knows whether it arrived, it is sent again: the team prefers to read it twice, and it says so.
  // Email does not need it: its service sends once what has the same key, and refuses it with other words.
  const { subject, text, values } = attempt > 1 && destination.messenger.name !== "email" ? maybeRepeated(message, file.team.language) : message;
  try {
    await destination.messenger.send({ to: destination.to, text, ...(subject === undefined ? {} : { subject }), ...(values === undefined ? {} : { values }), idempotencyKey: dedupeKey ?? id });
  } catch (error) {
    if (attempt >= maxAttempts || isPermanent(error)) {
      const others = team.filter((one) => one !== destination);
      const notice = undeliveredNotice(PLACES[destination.messenger.name] ?? destination.messenger.name, file.team.language);
      // Once a day for each place.
      await storage.forTenant(tenantId, (store) => tell(store, { ...line, team: others }, notice, `undelivered:${to}:${toLocal(clock.now(), file.timeZone).date}`));
    }
    throw error;
  }
}

// ---------------------------------------------------------------- the limit of the month

/** Two calls at once spend two minutes each minute: it is looked at while they last, and not only when they end. */
export async function watchLimit({ storage, clock }: PhoneRuntime, line: PhoneLine, afterMs = MINUTE): Promise<void> {
  if (typeof line.file.limit?.whenReached !== "object") return;
  const at = new Date(Math.ceil((clock.now().getTime() + afterMs) / MINUTE) * MINUTE).toISOString();
  await storage.forTenant(line.tenantId, (store) => store.jobs.enqueue({ type: JOB.limit, payload: {}, dedupeKey: `${JOB.limit}:watch:${at}`, runAt: at }));
}

async function applyLimit(runtime: PhoneRuntime, line: PhoneLine, { payload }: Job): Promise<void> {
  const { storage, clock, logger } = runtime;
  const isStart = ofLimit.parse(payload).isStart === true;
  const { tenantId, file, passCallsTo } = line;
  const { limit, timeZone, team } = file;
  const now = clock.now();
  const month = monthOf(now, timeZone);
  // No call lasts longer than this: the platform ends it.
  const since = new Date(Math.max(month.from.getTime(), now.getTime() - (file.line.maxMinutesPerCall + 1) * MINUTE)).toISOString();
  const { usage, before, running } = await storage.forServer(tenantId, async (_, { phone }) => ({ usage: await phone.usage(month.from.toISOString(), month.to.toISOString()), before: await phone.passesTo(), running: await phone.running(since) }));
  const minutes = (usage.seconds + running.seconds) / 60;
  const isReached = limit !== undefined && minutes >= limit.minutesPerMonth;
  const goesTo = typeof limit?.whenReached === "object" ? limit.whenReached.callsGoTo : undefined;
  const wanted = isReached && goesTo !== undefined ? goesTo : null;

  if (wanted !== before && passCallsTo !== undefined) {
    // First the platform: when it cannot be done, the team is not told that it was.
    await passCallsTo(wanted);
    await storage.forServer(tenantId, (_, { phone }) => phone.setPassesTo(wanted));
  } else if (isStart && passCallsTo !== undefined && (goesTo !== undefined || before !== null)) {
    // After restoring a copy, what is written here may not be how the platform is: it could go on passing the calls.
    await passCallsTo(wanted).catch((error: unknown) => logger.child("phone", { tenantId }).warn("Nobody could check in the platform where the calls go", { error }));
  }
  if (!isReached && running.calls > 0 && limit !== undefined) await watchLimit(runtime, line, Math.max(MINUTE, ((limit.minutesPerMonth - minutes) / running.calls) * MINUTE));
  const use = {
    minutes,
    limit: limit?.minutesPerMonth ?? 0,
    usd: usage.costUsd + ((usage.seconds + running.seconds - usage.pricedSeconds) / 60) * (limit?.usdPerMinute ?? 0),
    until: month.nextDay,
    ...(goesTo === undefined ? {} : { goesTo }),
  };
  await storage.forServer(tenantId, async (store, { phone }) => {
    const say = (kind: Parameters<typeof limitNotice>[0], key: string): Promise<void> => tell(store, line, limitNotice(kind, use, team.language), `limit:${key}:${month.name}`);
    if (before !== null && wanted === null) await say("back", `back:${before}`);
    if (limit === undefined) return;
    if (isReached) {
      if (await phone.isFirstOf(month.name, "reached")) await say("reached", "reached");
    } else if (minutes >= limit.minutesPerMonth * limit.warnAt && (await phone.isFirstOf(month.name, "warned"))) await say("near", "near");
    // On the first day of the next month the assistant answers again.
    if (wanted !== null) await store.jobs.enqueue({ type: JOB.limit, payload: {}, dedupeKey: `${JOB.limit}:month:${month.nextDay}`, runAt: month.to.toISOString() });
  });
}

// ---------------------------------------------------------------- keeping each call

async function keepInSheet(_: PhoneRuntime, line: PhoneLine, { payload }: Job): Promise<void> {
  const record = await line.gateway.recordOf(ofCall.parse(payload).callId);
  if (record === null || line.sheet === undefined) return;
  const { file } = line;
  const { columns, row } = callRow(record.call, record.facts.contact, file.team.language, file.timeZone);
  await line.sheet.add(record.call.callId, columns, [row]);
}

async function keepInCrm(_: PhoneRuntime, line: PhoneLine, { payload }: Job): Promise<void> {
  const { crm, tenantId, file } = line;
  const record = await line.gateway.recordOf(ofCall.parse(payload).callId);
  if (record === null || crm === undefined) return;
  const { call, facts } = record;
  const lead = leadOf(call, facts, "ai-agent:voice");
  if (lead === undefined) return;
  const { summary } = facts.report;
  const key = `call:${call.callId}`;
  const { externalId } = await crm.createLead(tenantId, { ...lead, message: summary }, key);
  if (file.crm?.notesUrl !== undefined) await crm.addNote(tenantId, { leadId: externalId, body: summary }, `${key}:note`);
}

// ---------------------------------------------------------------- writing to a customer

interface Text {
  /** The same text is never sent twice, whatever happens. */
  id: string;
  to: string;
  conversationId: string;
  words: CustomerWords;
  language: Language;
}

async function sendText({ storage, logger, alerts, serverSecret, countAttempt }: PhoneRuntime, { tenantId, file, texts }: PhoneLine, { id, to, conversationId, words, language }: Text): Promise<void> {
  const kind: TextKind = words.kind;
  const messenger: Messenger | undefined = texts[kind];
  if (messenger === undefined) return;
  const contact = contactOf(serverSecret, to);
  const log = logger.child("phone", { tenantId, conversationId, kind, to: maskPhone(to) });
  const count = await countAttempt(tenantId, "phone-texts", DAY);
  if (count > TEXTS_A_DAY) {
    log.warn("A text was not sent: this business sent too many today");
    if (count === TEXTS_A_DAY + 1) await alerts.send({ level: "critical", title: "Too many texts in one day", message: `${file.name} sent ${TEXTS_A_DAY} texts today, and no more will leave until tomorrow. Look at its calls.`, tenantId });
    return;
  }
  const isMine = await storage.forServer(tenantId, (_, { phone }) => phone.startText({ id, conversationId, contact, kind }));
  // It was sent, it may have been, or they asked for no more.
  if (!isMine) return;
  const end = (status: "sent" | "unknown" | "refused", externalId?: string): Promise<void> => storage.forServer(tenantId, (_, { phone }) => phone.endText(id, status, externalId));
  try {
    const { externalId } = await messenger.send({ to, ...customerText(words, language), idempotencyKey: id });
    await end("sent", externalId);
  } catch (error) {
    const { code } = toAppError(error);
    // The only answer that surely means that it did not leave and that it can leave later.
    if (code === "rate_limited") {
      await storage.forServer(tenantId, (_, { phone }) => phone.forgetText(id));
      throw error;
    }
    // A phone that cannot get texts, or somebody who asked for no more, is no failure of ours.
    const isRefused = code === "forbidden" || code === "invalid_input" || code === "not_found";
    await end(isRefused ? "refused" : "unknown");
    log.warn(isRefused ? "A text was refused" : "Nobody knows whether a text was sent, so it is not sent again", { error });
    if (code === "unauthorized") throw error;
  }
}

/** Only this server can make it: from a list of phones, nobody can tell whose it is. */
export const contactOf = (serverSecret: string, phone: string): string => sha256(`${serverSecret} text ${phone.replace(/\D/g, "").slice(-10)}`);

async function answerMissedCall(runtime: PhoneRuntime, line: PhoneLine, { payload }: Job): Promise<void> {
  const { storage, clock, serverSecret } = runtime;
  const { tenantId, file, gateway } = line;
  const { callId } = ofCall.parse(payload);
  const record = await gateway.recordOf(callId);
  if (record === null || !isMissed(record.facts.report)) return;
  const { call } = record;
  const to = textable(call.from, file.team.phone);
  if (to === undefined || file.line.blocked.includes(to)) return;
  const now = clock.now();
  const morning = dayAfter(now, file.timeZone);
  if (morning > now) {
    await storage.forTenant(tenantId, (store) => store.jobs.enqueue({ type: JOB.missedCall, payload: { callId }, conversationId: call.conversationId, dedupeKey: `${JOB.missedCall}:${callId}:morning`, runAt: morning.toISOString() }));
    return;
  }
  const isNeeded = await storage.forServer(tenantId, async (_, { phone }) => {
    const last = await phone.lastText(contactOf(serverSecret, to), "missed_call");
    if (last !== null && now.getTime() - Date.parse(last) < DAY) return false;
    // They called again and got what they wanted.
    const since = await phone.between(call.startedAt, now.toISOString());
    return !since.some((one) => one.callId !== callId && one.from === call.from && one.report !== undefined && !isMissed(one.report));
  });
  if (isNeeded) await sendText(runtime, line, { id: `missed_call:${callId}`, to, conversationId: call.conversationId, words: { kind: "missed_call", business: file.name }, language: call.language });
}

/** The visit as it is now, and the call in which its customer agreed. Undefined when nothing has to be sent. */
async function agreedVisit({ storage }: PhoneRuntime, line: PhoneLine, { payload }: Job): Promise<{ booking: Booking; conversationId: string; language: Language; visit: Visit } | undefined> {
  const visit = ofVisit.parse(payload);
  const { tenantId, calendar } = line;
  const agreed = await storage.forServer(tenantId, async (store, { phone }) => {
    const conversationId = await phone.agreedToTexts(visit.visit);
    const conversation = conversationId === null ? null : await store.conversations.get(conversationId);
    return conversation === null ? undefined : { conversationId: conversation.id, language: conversation.language };
  });
  if (agreed === undefined || calendar === undefined) return undefined;
  const { phone, email } = visit;
  const found = await calendar.findBookings(tenantId, { ...(phone === undefined ? {} : { phone }), ...(phone !== undefined || email === undefined ? {} : { email }) });
  const booking = found.find(({ id }) => id === visit.visit);
  if (booking === undefined || booking.status !== "confirmed") return undefined;
  return { booking, ...agreed, visit };
}

const isSameTime = (one: string, other: string): boolean => Date.parse(one) === Date.parse(other);

async function remind(runtime: PhoneRuntime, line: PhoneLine, job: Job): Promise<void> {
  const found = await agreedVisit(runtime, line, job);
  if (found === undefined) return;
  const { booking, conversationId, language, visit } = found;
  const { startsAt } = booking;
  const { file } = line;
  // Somebody moved it in the calendar, by hand.
  const now = runtime.clock.now();
  if (!isSameTime(startsAt, visit.startsAt)) return runtime.storage.forTenant(line.tenantId, (store) => planTexts(store, line, { ...visit, startsAt }, conversationId, now));
  // This server was stopped at that time, and now it is of no use.
  const isLate = Date.parse(startsAt) - now.getTime() < Math.min(HOUR, ((file.texts?.reminder?.hoursBefore ?? 0) * HOUR) / 2);
  const to = textable(booking.customerPhone, file.team.phone);
  if (isLate || to === undefined) return;
  await sendText(runtime, line, { id: `reminder:${booking.id}:${Date.parse(startsAt)}`, to, conversationId, language, words: { kind: "reminder", business: file.name, name: firstNameOf(booking.customerName), startsAt, timeZone: file.timeZone } });
}

async function askForReview(runtime: PhoneRuntime, line: PhoneLine, job: Job): Promise<void> {
  const { storage, clock, serverSecret } = runtime;
  const { tenantId, file } = line;
  const review = file.texts?.review;
  const found = await agreedVisit(runtime, line, job);
  if (found === undefined || review === undefined) return;
  const { booking, conversationId, language, visit } = found;
  const now = clock.now();
  if (!isSameTime(booking.startsAt, visit.startsAt)) return storage.forTenant(tenantId, (store) => planTexts(store, line, { ...visit, startsAt: booking.startsAt }, conversationId, now));
  const ready = dayAfter(new Date(Date.parse(booking.endsAt) + review.hoursAfter * HOUR), file.timeZone);
  // It is not over yet: how long it takes was not known when this was planned.
  if (ready > now) {
    await storage.forTenant(tenantId, (store) => store.jobs.enqueue({ type: JOB.review, payload: visit, conversationId, dedupeKey: `${JOB.review}:${visit.visit}:${Date.parse(visit.startsAt)}:end:${ready.getTime()}`, runAt: ready.toISOString() }));
    return;
  }
  const to = textable(booking.customerPhone, file.team.phone);
  // A week later nobody knows what it is about.
  if (to === undefined || now.getTime() - ready.getTime() > 7 * DAY) return;
  const last = await storage.forServer(tenantId, (_, { phone }) => phone.lastText(contactOf(serverSecret, to), "review"));
  if (last !== null && now.getTime() - Date.parse(last) < REVIEW_EVERY) return;
  await sendText(runtime, line, { id: `review:${booking.id}`, to, conversationId, language, words: { kind: "review", business: file.name, name: firstNameOf(booking.customerName), link: review.link } });
}

/** Answers of the same phone in one hour that reach the team. */
const REPLIES_AN_HOUR = 20;

/** What a customer answered to a text. Returns what has to be said back, or nothing. */
export async function receiveText({ storage, serverSecret, countAttempt }: PhoneRuntime, line: PhoneLine, { id, from, text, asks }: InboundSms): Promise<string | undefined> {
  const { tenantId, file } = line;
  const contact = contactOf(serverSecret, from);
  if (asks === "stop") {
    await storage.forServer(tenantId, (_, { phone }) => phone.stopTexts(contact));
    // To STOP, in English, Twilio answers by itself, and then drops this one.
    return file.languages.map((language) => stoppedText(file.name, language)).join(" ");
  }
  if (asks === "start") {
    await storage.forServer(tenantId, (_, { phone }) => phone.allowTexts(contact));
    return undefined;
  }
  if ((await countAttempt(tenantId, `phone-reply:${contact}`, HOUR)) > REPLIES_AN_HOUR) return undefined;
  await storage.forTenant(tenantId, (store) => tell(store, line, replyNotice({ from, text }, file.team.language), `reply:${id}`));
  return undefined;
}

// ---------------------------------------------------------------- the week

async function tellWeek({ storage, clock }: PhoneRuntime, line: PhoneLine, { payload }: Job): Promise<void> {
  const { tenantId, file } = line;
  const { weeklySummary, timeZone, team, limit } = file;
  if (weeklySummary === undefined) return;
  const { date } = ofWeek.parse(payload);
  const now = clock.now();
  const { from, to } = weekBefore(date);
  const start = (day: string): string => momentOf(day, "00:00", timeZone).toISOString();
  const month = monthOf(now, timeZone);
  await storage.forServer(tenantId, async (store, { phone }) => {
    const calls = await phone.between(start(from), start(date));
    const { calls: before } = await phone.usage(start(weekBefore(from).from), start(from));
    const used = limit === undefined ? undefined : await phone.usage(month.from.toISOString(), month.to.toISOString());
    const results: Record<string, number> = {};
    for (const { report } of calls) if (report !== undefined) results[report.result] = (results[report.result] ?? 0) + 1;
    const closed = calls.filter(({ startedAt }) => !isOpen({ timeZone, hours: team.hours, closedDays: team.closedDays }, new Date(startedAt))).length;
    const notice = weekNotice(
      { from, to, calls: calls.length, minutes: calls.reduce((sum, { seconds }) => sum + seconds, 0) / 60, closed, results, before, ...(limit === undefined || used === undefined ? {} : { month: { minutes: used.seconds / 60, limit: limit.minutesPerMonth } }) },
      team.language,
    );
    await tell(store, line, notice, `weekly:${date}`);
    await planWeek(store, line, now);
  });
}

// ---------------------------------------------------------------- all of them

const HANDLERS: Readonly<Record<(typeof JOB)[keyof typeof JOB], (runtime: PhoneRuntime, line: PhoneLine, job: Job) => Promise<void>>> = {
  [JOB.notice]: noticeOfCall,
  [JOB.send]: sendNotice,
  [JOB.limit]: applyLimit,
  [JOB.sheet]: keepInSheet,
  [JOB.crm]: keepInCrm,
  [JOB.missedCall]: answerMissedCall,
  [JOB.reminder]: remind,
  [JOB.review]: askForReview,
  [JOB.weekly]: tellWeek,
};

export function handlePhoneJobs(worker: PostgresJobWorker, runtime: PhoneRuntime): void {
  for (const [type, handle] of Object.entries(HANDLERS)) {
    worker.on(type, async (job) => {
      const line = runtime.lineOf(job.tenantId);
      if (line === undefined) {
        // Its folder was taken away: nobody answers its phone any more, and nothing is written to its customers.
        if (type !== JOB.notice && type !== JOB.send) return;
        // What the team did not read, somebody has to know: the worker says it when a job ends like this. It is kept.
        throw new AppError("not_found", AWAY);
      }
      await handle(runtime, line, job);
    });
  }
}
