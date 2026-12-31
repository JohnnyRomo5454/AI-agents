/** What the receptionist can do besides searching the documents, which `packages/knowledge` gives, and calling a person, which the engine gives. */
import { AppError, type ActionLedger, type Booking, type CrmPort, type Language, type TenantId, type Tool } from "@ai-agents/contracts";
import { defineTool } from "@ai-agents/agent-engine";
import { cleanText } from "@ai-agents/core";
import { sayDigits, sayMoment, sayPhone, spellEmail } from "@ai-agents/voice";
import { z } from "zod";
import { Agenda, type AgendaDeps, type FoundTimes, type TimeOption } from "./agenda.ts";

/** What any call needs, also the ones of a business without a calendar. */
export const CALL_TOOLS = ["take_message", "report_emergency", "end_call"] as const;
export const VISIT_TOOLS = ["find_times", "book_visit", "check_visit", "change_visit", "cancel_visit"] as const;
export const RECEPTIONIST_TOOLS = ["search_knowledge", ...VISIT_TOOLS, ...CALL_TOOLS] as const;

/** Counts one more of `key` in the current window and says how many there are. It must hold with several servers. */
export type CountAttempt = (tenantId: TenantId, key: string, windowMs: number) => Promise<number>;

export interface Service {
  /** The name in the calendar. */
  id: string;
  minutes: number;
  name: Record<Language, string>;
}

export interface CallToolDeps {
  crm: CrmPort;
  source?: string;
  /** What the team reads. With it, a message is written in that language, whatever the caller speaks. */
  teamLanguage?: Language;
}

export interface VisitToolDeps extends AgendaDeps {
  countAttempt: CountAttempt;
  /** A chat, unlike a call, can last longer than the visits booked in it. */
  chatLedger?: Pick<ActionLedger, "ofConversation">;
  services: readonly Service[];
  /** To move or cancel a visit with less time than this costs `fee`, and it is said before doing it. */
  lateChange?: { hours: number; fee: Record<Language, string> };
  /** The business can write to who has a visit. Then they are asked, and nobody gets a text without having said yes to it. */
  sendsTexts?: boolean;
}

export type ReceptionistToolDeps = VisitToolDeps & CallToolDeps;

type Problem = "taken" | "already_booked" | "not_found" | "too_many" | "already_cancelled" | "passed";

export interface VisitResult extends Partial<TimeOption> {
  done: boolean;
  code?: string;
  service?: string;
  problem?: Problem;
  /** Other free times, when that one was taken. */
  options?: TimeOption[];
  notice?: string;
}

export interface VisitsFound {
  found: boolean;
  visits: (TimeOption & { code: string; service: string; status: Booking["status"] })[];
  problem?: Problem;
  notice?: string;
}

/** What `book_visit` has besides, when the business sends texts. */
export interface MayText {
  mayText?: boolean;
}

const HOUR = 60 * 60_000;
/** Tries in one hour, as in the support agent: by call, by code, and by phone or email. */
const MAX_TRIES = { conversation: 5, code: 10, contact: 10 } as const;
/** Visits that one call can book. A house and an office are two; ten are somebody filling the calendar of a business. */
const MAX_BOOKED = 3;

const FOUND: Record<FoundTimes["match"], string> = {
  exact: "Free now. Say the whole date, and when they accept, book it with this startsAt.",
  free: "Free now. Offer these and no others, and book the chosen one with its startsAt.",
  other_time: "What they asked for is not free. Say it, and offer these.",
  none: "There is nothing free. Offer to take a message.",
  ask: "Nothing was looked for yet. Ask them what the problem says.",
};
const NOTICES: Record<Problem, string> = {
  taken: "Somebody took that time. Nothing was done. Say it, and offer the options.",
  already_booked: "They already have this visit, at this time. Nothing new was booked. To move it use change_visit. Only when they really want two visits, ask again with isAnotherVisit.",
  not_found: "Those details do not match any visit. Do not say which one is wrong. They can check them, or leave a message.",
  too_many: "Too many tries. Nothing was checked. Do not try again: offer a person or take a message.",
  already_cancelled: "That visit was already cancelled.",
  passed: "That visit has started or has passed. Nothing was done. Offer a person.",
};

const digitsOf = (text: string): string => text.replace(/\D/g, "");
const endOf = (startsAt: string, minutes: number): string => new Date(Date.parse(startsAt) + minutes * 60_000).toISOString();
const phoneKey = (phone: string): string => digitsOf(phone).slice(-10);

/** Ten digits, or eleven with the 1. Of another country it starts with + and can be shorter. Nobody can call back a number that lacks one. */
function isWholePhone(phone: string): boolean {
  if (!/^\+?[\d\s().-]+$/.test(phone)) return false;
  const digits = digitsOf(phone);
  if (digits.startsWith("1")) return digits.length === 11;
  return digits.length >= (phone.startsWith("+") ? 8 : 10) && digits.length <= 15;
}
const phoneOf = z
  .string()
  .trim()
  .max(30)
  .refine(isWholePhone, "is not a whole phone number: say that some digits are missing or left over, and ask for it again, digit by digit")
  .describe("In digits, as they said it. Never take it from the number that calls");
/** What they hear before accepting must be all that is done, in one line and with nothing hidden. */
const line = (max: number) => z.string().transform(cleanText).pipe(z.string().min(1).max(max));
const email = z.email().max(200);
const instant = z.iso.datetime().describe("Exactly the startsAt that a tool returned. Never calculate it");
const code = z.string().trim().max(40).transform(digitsOf).pipe(z.string().length(6)).describe("The six digits of the visit");

/** The number that calls is not one of them: anybody can make a call seem to come from another phone. */
interface Proof {
  code?: string | undefined;
  phone?: string | undefined;
  email?: string | undefined;
}
const PROOF = { code: code.optional(), phone: phoneOf.optional(), email: email.optional().describe("As they spelled it") };
const isEnough = ({ code: one, phone, email: other }: Proof): boolean => [one, phone, other].filter((detail) => detail !== undefined).length >= 2;
const PROOF_NEEDED = { message: "Two of these are needed: the code of the visit, and the phone and the email that it was made with. Ask for them", path: ["code"] };

export const createReceptionistTools = (deps: ReceptionistToolDeps): Tool[] => [...createVisitTools(deps), ...createCallTools(deps)];

/** To book, see, move and cancel visits in the calendar of the business. */
export function createVisitTools(deps: VisitToolDeps): Tool[] {
  const { calendar, clock, countAttempt, services, lateChange, sendsTexts = false } = deps;
  const agenda = new Agenda(deps);
  const service = z.enum(services.map(({ id }) => id));
  const nameOf = (id: string, language: Language): string => services.find((one) => one.id === id)?.name[language] ?? id;
  const say = (startsAt: string, language: Language): string => {
    const moment = sayMoment(agenda.local(startsAt), language, agenda.today());
    return language === "es" ? `el ${moment}` : `on ${moment}`;
  };
  const optionOf = (startsAt: string): TimeOption => ({ startsAt, ...agenda.local(startsAt) });
  const refused = (problem: Problem, rest: Partial<VisitResult> = {}): VisitResult => ({ done: false, problem, ...rest, notice: NOTICES[problem] });

  const hasPassed = ({ startsAt }: { startsAt: string }): boolean => Date.parse(startsAt) <= clock.now().getTime();
  const feeFor = (startsAt: string, language: Language): string => {
    if (lateChange === undefined || Date.parse(startsAt) - clock.now().getTime() >= lateChange.hours * HOUR) return "";
    return language === "es" ? `. Falta poco para la visita, así que tiene un cargo de ${lateChange.fee.es}` : `. It is short notice, so there is a fee of ${lateChange.fee.en}`;
  };

  /** Counted before looking, so many tries at the same time also count. */
  async function hasTries(tenantId: TenantId, conversationId: string, { code: one, phone, email: other }: Proof): Promise<boolean> {
    const tries = [
      { key: `conversation:${conversationId}`, max: MAX_TRIES.conversation },
      ...(one === undefined ? [] : [{ key: `code:${one}`, max: MAX_TRIES.code }]),
      ...(phone === undefined ? [] : [{ key: `contact:${phoneKey(phone)}`, max: MAX_TRIES.contact }]),
      ...(other === undefined ? [] : [{ key: `contact:${other.toLowerCase()}`, max: MAX_TRIES.contact }]),
    ];
    const counts = await Promise.all(tries.map(({ key }) => countAttempt(tenantId, `visit:${key}`, HOUR)));
    return tries.every(({ max }, index) => (counts[index] ?? Infinity) <= max);
  }

  /** The visits that all the given details match. */
  async function visitsOf(tenantId: TenantId, { code: one, phone, email: other }: Proof): Promise<Booking[]> {
    const found = await calendar.findBookings(tenantId, { ...(phone === undefined ? {} : { phone }), ...(other === undefined ? {} : { email: other }) });
    return one === undefined ? found : found.filter(({ id }) => id === one);
  }

  async function bookedInChat(ledger: Pick<ActionLedger, "ofConversation">, tenantId: TenantId, conversationId: string, phone: string, serviceId: string): Promise<Booking | undefined> {
    const codes = new Set<string>();
    for (const { tool, outcome } of await ledger.ofConversation({ tenantId, conversationId })) {
      if (tool !== "book_visit" || !outcome?.ok) continue;
      const result = JSON.parse(outcome.content) as VisitResult;
      if (result.done && result.code !== undefined) codes.add(result.code);
    }
    if (codes.size === 0) return undefined;
    const visits = await calendar.findBookings(tenantId, { phone });
    return visits.find((one) => codes.has(one.id) && one.service === serviceId && one.status === "confirmed" && !hasPassed(one));
  }

  /** The visit at that time, once its owner proved it. */
  async function ownVisit(tenantId: TenantId, conversationId: string, given: Proof, startsAt: string): Promise<Booking | VisitResult> {
    if (!(await hasTries(tenantId, conversationId, given))) return refused("too_many");
    const matches = (await visitsOf(tenantId, given)).filter((one) => Date.parse(one.startsAt) === Date.parse(startsAt));
    const visit = matches.find(({ status }) => status === "confirmed") ?? matches[0];
    if (visit === undefined) return refused("not_found");
    return hasPassed(visit) ? refused("passed") : visit;
  }

  const done = ({ id, service: what, startsAt }: Booking): VisitResult => ({ done: true, code: id, service: what, ...optionOf(startsAt) });
  const isConflict = (error: unknown): boolean => error instanceof AppError && error.code === "conflict";

  return [
    defineTool({
      name: "find_times",
      description:
        "Free times for a service. Give the words of the caller about the day and the hour, as they said them: this tool knows the calendar and works out the date. Use it before offering any time, and again when they choose or want another.",
      input: z.object({
        service,
        when: line(200).describe('Their words: "tomorrow at three", "el martes por la tarde", "as soon as possible"'),
        not: z.array(instant).max(20).optional().describe("The ones that they did not want"),
      }),
      effect: "read",
      approval: "none",
      run: async ({ service: what, when, not }, { tenantId }) => {
        const found = await agenda.find(tenantId, what, when, not);
        return { service: what, ...found, notice: FOUND[found.match] };
      },
    }),
    defineTool({
      name: "book_visit",
      description: "Books a visit. Needs a startsAt that find_times returned, their name, a phone and the address. The caller hears everything and has to say yes.",
      input: z.object({
        service,
        startsAt: instant,
        name: line(80).describe("As they said it. Ask them to spell it if it is not clear"),
        phone: phoneOf,
        address: line(160).describe("Where the visit is"),
        email: email.optional().describe("Only if they want the confirmation in writing"),
        isAnotherVisit: z.boolean().optional().describe("Only when they have one of this service in this call and want two"),
        ...(sendsTexts ? { mayText: z.boolean().describe("Ask it before booking: whether they want a text message that reminds them of this visit. false when they did not say") } : {}),
      }),
      effect: "external",
      approval: "customer",
      describe: ({ service: what, startsAt, name, phone, address, email: other, ...rest }, language) => {
        const details = [
          `${language === "es" ? "a nombre de" : "for"} ${name}`,
          `${language === "es" ? "teléfono" : "phone"} ${sayPhone(phone, language)}`,
          `${language === "es" ? "en" : "at"} ${address}`,
          ...(other === undefined ? [] : [`${language === "es" ? "correo" : "email"} ${spellEmail(other, language)}`]),
          // Part of what they say yes to.
          ...((rest as MayText).mayText === true ? [language === "es" ? "y escribirte mensajes de texto sobre esta visita" : "and send you text messages about this visit"] : []),
        ].join("; ");
        return language === "es" ? `reservar ${nameOf(what, "es")} ${say(startsAt, "es")}; ${details}` : `book ${nameOf(what, "en")} ${say(startsAt, "en")}; ${details}`;
      },
      run: async ({ service: what, startsAt, name, phone, address, email: other, isAnotherVisit }, { tenantId, conversationId, idempotencyKey }) => {
        const visit = { service: what, customerName: name, customerPhone: phone, ...(other === undefined ? {} : { customerEmail: other }), notes: address, startsAt, endsAt: endOf(startsAt, services.find(({ id }) => id === what)?.minutes ?? 0) };
        // A call books a service once: whoever changes their mind moves the visit, and does not end with two.
        const once = `${conversationId}:${what}:${phoneKey(phone)}`;
        if ((await countAttempt(tenantId, `book:${conversationId}`, HOUR)) > MAX_BOOKED) return refused("too_many");
        try {
          if (deps.chatLedger !== undefined) {
            // Only visits made in this thread count. Check their current state, including changes by phone.
            if (isAnotherVisit !== true) {
              const previous = await bookedInChat(deps.chatLedger, tenantId, conversationId, phone, what);
              if (previous !== undefined) return refused("already_booked", { code: previous.id, service: what, ...optionOf(previous.startsAt) });
            }
            return done(await calendar.book(tenantId, visit, idempotencyKey));
          }
          const first = await calendar.book(tenantId, visit, isAnotherVisit === true ? idempotencyKey : once);
          const now = (await calendar.findBookings(tenantId, { phone })).find(({ id }) => id === first.id);
          if (now !== undefined && now.status === "confirmed") return Date.parse(now.startsAt) === Date.parse(startsAt) ? done(now) : refused("already_booked", { code: now.id, service: what, ...optionOf(now.startsAt) });
          // The one of before was cancelled in this same call.
          return done(await calendar.book(tenantId, visit, `${once}:${idempotencyKey}`));
        } catch (error) {
          if (!isConflict(error)) throw error;
          return refused("taken", { service: what, options: await agenda.instead(tenantId, what, startsAt) });
        }
      },
    }),
    defineTool({
      name: "check_visit",
      description: "The visits of whoever proves that they are theirs, with two of these: the code, the phone and the email that it was made with. Ask for them, and never guess them.",
      input: z.object(PROOF).refine(isEnough, PROOF_NEEDED),
      effect: "read",
      approval: "none",
      run: async (given, { tenantId, conversationId }): Promise<VisitsFound> => {
        if (!(await hasTries(tenantId, conversationId, given))) return { found: false, visits: [], problem: "too_many", notice: NOTICES.too_many };
        const visits = (await visitsOf(tenantId, given)).filter((one) => !hasPassed(one)).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
        if (visits.length === 0) return { found: false, visits: [], problem: "not_found", notice: NOTICES.not_found };
        return { found: true, visits: visits.slice(0, 3).map(({ id, service: what, startsAt, status }) => ({ code: id, service: what, ...optionOf(startsAt), status })) };
      },
    }),
    defineTool({
      name: "change_visit",
      description: "Moves a visit to another time, in one step. Needs two proofs, as check_visit, the startsAt of the visit now, and a new one that find_times returned. The caller has to say yes.",
      input: z.object({ ...PROOF, startsAt: instant, newStartsAt: instant }).refine(isEnough, PROOF_NEEDED),
      effect: "external",
      approval: "customer",
      describe: ({ startsAt, newStartsAt }, language) =>
        language === "es" ? `mover la visita que era ${say(startsAt, "es")}; ahora será ${say(newStartsAt, "es")}${feeFor(startsAt, "es")}` : `move the visit that was ${say(startsAt, "en")}; now it will be ${say(newStartsAt, "en")}${feeFor(startsAt, "en")}`,
      run: async ({ startsAt, newStartsAt, ...given }, { tenantId, conversationId, idempotencyKey }) => {
        const visit = await ownVisit(tenantId, conversationId, given, startsAt);
        if ("done" in visit) return visit;
        if (visit.status === "cancelled") return refused("already_cancelled");
        try {
          return done(await calendar.reschedule(tenantId, visit.id, { startsAt: newStartsAt, endsAt: endOf(newStartsAt, (Date.parse(visit.endsAt) - Date.parse(visit.startsAt)) / 60_000) }, idempotencyKey));
        } catch (error) {
          if (!isConflict(error)) throw error;
          return refused("taken", { service: visit.service, options: await agenda.instead(tenantId, visit.service, newStartsAt) });
        }
      },
    }),
    defineTool({
      name: "cancel_visit",
      description: "Cancels a visit. Needs two proofs, as check_visit, and its startsAt. The caller has to say yes.",
      input: z.object({ ...PROOF, startsAt: instant }).refine(isEnough, PROOF_NEEDED),
      effect: "external",
      approval: "customer",
      describe: ({ startsAt }, language) => (language === "es" ? `cancelar la visita ${say(startsAt, "es")}${feeFor(startsAt, "es")}` : `cancel the visit ${say(startsAt, "en")}${feeFor(startsAt, "en")}`),
      run: async ({ startsAt, ...given }, { tenantId, conversationId, idempotencyKey }) => {
        const visit = await ownVisit(tenantId, conversationId, given, startsAt);
        if ("done" in visit) return visit;
        if (visit.status === "cancelled") return refused("already_cancelled");
        return done(await calendar.cancel(tenantId, visit.id, idempotencyKey));
      },
    }),
  ];
}

const WRITTEN_IN: Record<Language, string> = { en: "in English", es: "in Spanish" };

export function createCallTools({ crm, source = "ai-agent:voice", teamLanguage }: CallToolDeps): Tool[] {
  const about =
    teamLanguage === undefined
      ? "What they need, with their words. Of a visit, also the day and the place that they asked for"
      : `What they need, ${WRITTEN_IN[teamLanguage]} even if they speak another language: it is what the team reads. Of a visit, also the day and the place that they asked for. Stay close to their words, and leave names, addresses and numbers as they said them`;
  return [
    defineTool({
      name: "take_message",
      description: "Leaves a message for the team: when nobody can talk, when it is something that you cannot do, or when they prefer it. If they want a visit, first ask which day suits them and where, and write both in it. Repeat their phone before you use it. With a correction, use it again.",
      input: z.object({
        about: line(500).describe(about),
        name: line(80).optional(),
        phone: phoneOf.optional().describe("Where to call them. Without it, the team only has the number that they called from"),
        isUrgent: z.boolean().optional(),
        visitFor: line(120).optional().describe("Only when they want a visit and said when: that day and hour, with their words. Nothing is booked with it: the team confirms it"),
      }),
      effect: "external",
      approval: "none",
      run: async ({ about, name, phone, isUrgent = false }, { tenantId, conversationId, idempotencyKey }) => {
        const [firstName, ...rest] = name?.split(" ") ?? [];
        const lastName = rest.join(" ");
        // One lead for each call. A second message, or a correction, is a note of the same one.
        const { externalId } = await crm.createLead(
          tenantId,
          { ...(firstName === undefined ? {} : { firstName }), ...(lastName === "" ? {} : { lastName }), ...(phone === undefined ? {} : { phone }), message: about, source, conversationId },
          `message:${conversationId}`,
        );
        const who = [name, phone].filter((part) => part !== undefined).join(", ");
        await crm.addNote(tenantId, { leadId: externalId, body: `${isUrgent ? "URGENT. " : ""}Message by phone${who === "" ? "" : ` from ${who}`}: ${about}` }, idempotencyKey);
        return { taken: true, leadId: externalId, ...(phone === undefined ? {} : { phone }) };
      },
    }),
    defineTool({
      name: "report_emergency",
      description: "When somebody is in danger: a gas leak, a fire, somebody hurt or choking. Use it at once, before anything else. Tell them the number that it returns and nothing more, and pass them to a person.",
      input: z.object({ what: line(300).describe("What they said") }),
      effect: "read",
      approval: "none",
      run: async () => ({ isEmergency: true, callNow: "911" }),
    }),
    defineTool({
      name: "end_call",
      description: "Hangs up. When they say goodbye, when it is a wrong number, when it is a recording, when they want to sell something to the business, or when nobody answers after asking twice.",
      input: z.object({ reason: z.enum(["finished", "wrong_number", "recording", "selling", "nobody_speaks"]) }),
      effect: "read",
      approval: "none",
      run: async ({ reason }) => ({ reason }),
    }),
  ];
}

/** For who reads it aloud: "4 8 1 9 2 7". */
export const sayCode = (text: string, language: Language): string => `${sayDigits(text.slice(0, 3), language)}, ${sayDigits(text.slice(3), language)}`;
