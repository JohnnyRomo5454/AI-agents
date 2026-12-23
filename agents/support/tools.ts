/** What the support agent can do besides searching the documents, which `packages/knowledge` gives, and calling a person, which the engine gives. */
import type { CrmPort, OrderPort, OrderRecord, TenantId, Tool } from "@ai-agents/contracts";
import { defineTool } from "@ai-agents/agent-engine";
import { cleanText } from "@ai-agents/core";
import { z } from "zod";

export const SUPPORT_TOOLS = ["search_knowledge", "check_order_or_job", "create_lead"] as const;

/** Counts one more of `key` in the current window and says how many there are. It must hold with several servers. */
export type CountAttempt = (tenantId: TenantId, key: string, windowMs: number) => Promise<number>;

export interface SupportToolDeps {
  orders: OrderPort;
  crm: CrmPort;
  countAttempt: CountAttempt;
  /** IANA name of the time zone in which the customers read the times. */
  timeZone: string;
  /** How the CRM knows where a lead comes from. */
  source?: string;
}

const HOUR = 60 * 60_000;
/**
 * Tries in one hour. By conversation it stops somebody who guesses; by code and by contact it stops somebody who
 * opens a new conversation for each guess.
 */
const MAX_TRIES = { conversation: 5, code: 10, contact: 10 } as const;

const digitsOf = (text: string): string => text.replace(/\D/g, "");
/** With or without the country code. */
const phoneKey = (text: string): string => digitsOf(text).slice(-10);
/** A phone writes a long dash by itself: "JOB–1042". */
const normalCode = (code: string): string => code.toUpperCase().replace(/\s+/g, "").replace(/\p{Dash}/gu, "-");
const isEmail = (text: string): boolean => text.includes("@");
const normalContact = (contact: string): string => (isEmail(contact) ? contact.trim().toLowerCase() : phoneKey(contact));

function isOwner({ owner }: OrderRecord, contact: string): boolean {
  const given = normalContact(contact);
  if (isEmail(contact)) return owner.email?.trim().toLowerCase() === given;
  // "0142" alone is not a phone: it is what somebody could guess.
  return given.length >= 7 && owner.phone !== undefined && phoneKey(owner.phone) === given;
}

function localTime(startsAt: string, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(startsAt));
  const part = (type: string): string => parts.find((one) => one.type === type)?.value ?? "";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, time: `${part("hour")}:${part("minute")}` };
}

/** The same whether the code does not exist or belongs to somebody else: the difference would tell who is a customer. */
const NOT_FOUND = { found: false, notice: "No order matches that code with that phone or email. Do not say which of the two is wrong. They can check both and try again, or talk to a person." };
const TOO_MANY = { found: false, notice: "Too many tries. Nothing was checked. Do not try again: offer a person of the team." };

const phoneOf = z
  .string()
  .trim()
  .max(30)
  .refine((phone) => /^\+?[\d\s().-]+$/.test(phone) && digitsOf(phone).length >= 7 && digitsOf(phone).length <= 15, "is not a phone number");
/** What the customer reads before accepting must be all that is sent, in one line and with nothing hidden. */
const line = (max: number) => z.string().transform(cleanText).pipe(z.string().min(1).max(max));

const leadInput = z
  .object({
    name: line(80).optional().describe("As the customer wrote it"),
    phone: phoneOf.optional(),
    email: z.email().max(200).optional(),
    service: line(120).optional().describe("What they want to hire, in a few words"),
    message: line(500).describe("What the customer needs, in one or two sentences, with their words"),
  })
  .refine(({ phone, email }) => phone !== undefined || email !== undefined, { message: "A phone or an email is needed: ask the customer for one", path: ["phone"] });

export function createSupportTools({ orders, crm, countAttempt, timeZone, source = "ai-agent:web" }: SupportToolDeps): Tool[] {
  return [
    defineTool({
      name: "check_order_or_job",
      description:
        "Looks up an order, a job or a visit that the customer already has: its status and its day. Needs its code and the full phone or email that it was made with. Ask for both first, and never guess them.",
      input: z.object({
        code: z.string().trim().min(3).max(40).describe('As the customer gave it: "JOB-1042"'),
        contact: z.string().trim().min(5).max(200).describe("The full phone or email of the order, as the customer gave it"),
      }),
      effect: "read",
      approval: "none",
      run: async ({ code, contact }, { tenantId, conversationId }) => {
        // Counted before looking, so many tries at the same time also count.
        const tries = [
          { key: `conversation:${conversationId}`, max: MAX_TRIES.conversation },
          { key: `code:${normalCode(code)}`, max: MAX_TRIES.code },
          { key: `contact:${normalContact(contact)}`, max: MAX_TRIES.contact },
        ];
        const counts = await Promise.all(tries.map(({ key }) => countAttempt(tenantId, `order:${key}`, HOUR)));
        if (tries.some(({ max }, index) => (counts[index] ?? Infinity) > max)) return TOO_MANY;

        const order = await orders.find(tenantId, normalCode(code));
        if (order === null || !isOwner(order, contact)) return NOT_FOUND;
        const { service, status, startsAt } = order;
        return { found: true, code: order.code, service, status, ...(startsAt === undefined ? {} : localTime(startsAt, timeZone)) };
      },
    }),
    defineTool({
      name: "create_lead",
      description:
        "Sends the request of somebody who wants to hire or wants a quote to the team. Needs what they want and a phone or an email. Not for complaints, and it does not book anything.",
      input: leadInput,
      effect: "external",
      approval: "customer",
      describe: ({ name, phone, email, service, message }, language) => {
        const details = [name, phone, email, service].filter((part) => part !== undefined).join(", ");
        return language === "es" ? `enviar tu solicitud al equipo (${details}): "${message}"` : `send your request to the team (${details}): "${message}"`;
      },
      run: async ({ name, phone, email, service, message }, { tenantId, conversationId, idempotencyKey }) => {
        const [firstName, ...rest] = name?.split(" ") ?? [];
        const lastName = rest.join(" ");
        await crm.createLead(
          tenantId,
          {
            ...(firstName === undefined ? {} : { firstName }),
            ...(lastName === "" ? {} : { lastName }),
            ...(phone === undefined ? {} : { phone }),
            ...(email === undefined ? {} : { email }),
            ...(service === undefined ? {} : { service }),
            message,
            source,
            conversationId,
          },
          idempotencyKey,
        );
        return { received: true, notice: "The team has the request. Nothing is booked yet: a person will write to confirm the day and the price." };
      },
    }),
  ];
}
