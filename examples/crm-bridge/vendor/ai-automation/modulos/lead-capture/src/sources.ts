import { fold } from "../../../src/core/index.ts";
import type { LeadCaptureConfig } from "./config.ts";

/** The shape every source is converted to. */
export interface IncomingLead {
  source: string;
  /** Id given by the source. The same id twice is the same delivery, not a new request. */
  externalId?: string;
  firstName?: string;
  lastName?: string;
  /** As typed by the person. */
  email?: string;
  /** As typed by the person. */
  phone?: string;
  company?: string;
  service?: string;
  message?: string;
  /** Answers with no field of their own. They end up in the note. */
  extra: Record<string, string>;
  spam?: boolean;
}

export class InvalidPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPayloadError";
  }
}

type FormConfig = LeadCaptureConfig["form"];
type FieldName = keyof FormConfig["fieldNames"];

/** Compared without case, accents, spaces or separators: "E-mail", "e_mail" and "EMAIL" are the same. */
const FIELD_NAMES: Record<FieldName, readonly string[]> = {
  firstName: ["first name", "fname", "given name", "nombre", "nombres"],
  lastName: ["last name", "lname", "surname", "family name", "apellido", "apellidos"],
  fullName: ["full name", "name", "your name", "contact name", "nombre completo", "nombre y apellido"],
  email: ["email", "email address", "your email", "mail", "correo", "correo electronico"],
  phone: ["phone", "phone number", "mobile", "cell", "tel", "telephone", "whatsapp", "telefono", "celular", "movil"],
  company: ["company", "company name", "business", "organization", "empresa", "compania"],
  service: ["service", "product", "interest", "interested in", "servicio", "producto"],
  message: ["message", "comments", "comment", "details", "notes", "mensaje", "comentarios", "consulta"],
};

const MAX_TEXT = 5000;
const MAX_EXTRA_FIELDS = 30;

const fieldKey = (name: string): string => fold(name).replace(/[^\p{L}\p{N}]/gu, "");

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Text of a form answer. Lists (checkboxes) are joined; anything else is ignored. */
function toText(value: unknown): string {
  if (Array.isArray(value)) return value.map(toText).filter(Boolean).join(", ").slice(0, MAX_TEXT);
  if (typeof value === "string") return value.trim().slice(0, MAX_TEXT);
  return typeof value === "number" || typeof value === "boolean" ? String(value) : "";
}

function mapFields(answers: Record<string, unknown>, form: FormConfig): Omit<IncomingLead, "source"> {
  const lookup = new Map<string, FieldName>();
  for (const [field, names] of Object.entries(FIELD_NAMES) as [FieldName, readonly string[]][]) {
    for (const name of names) lookup.set(fieldKey(name), field);
  }
  // Configured names go last, so they win over the built-in ones.
  for (const [field, names] of Object.entries(form.fieldNames) as [FieldName, string[]][]) {
    for (const name of names) lookup.set(fieldKey(name), field);
  }

  const found: Partial<Record<FieldName, string>> = {};
  const extra: Record<string, string> = {};
  let spam = false;
  for (const [name, value] of Object.entries(answers)) {
    const text = toText(value);
    if (text === "") continue;
    if (form.honeypot !== "" && name === form.honeypot) {
      spam = true;
      continue;
    }
    const field = lookup.get(fieldKey(name));
    if (field !== undefined && found[field] === undefined) found[field] = text;
    else if (Object.keys(extra).length < MAX_EXTRA_FIELDS) extra[name] = text;
  }

  const { fullName, ...fields } = found;
  if (fullName !== undefined && fields.firstName === undefined) {
    const [first, ...rest] = fullName.split(/\s+/);
    fields.firstName = first;
    if (rest.length > 0) fields.lastName ??= rest.join(" ");
  }
  return { ...fields, extra, ...(spam && { spam }) };
}

/**
 * A flat object with the answers of the form, as sent by most form builders.
 * Only `submission_id` identifies the entry. A plain `id` is often the id of the form itself: trusting it
 * would drop the second request of the same person.
 */
export function normalizeWebForm(payload: unknown, form: FormConfig, source = "web_form"): IncomingLead {
  if (!isObject(payload)) throw new InvalidPayloadError("The web form must send an object with its fields");
  const { submission_id: submissionId, ...answers } = payload;
  const externalId = toText(submissionId);
  return { source, ...(externalId !== "" && { externalId }), ...mapFields(answers, form) };
}

function readId(value: unknown, name: string): string {
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    // Meta ids can be longer than a JavaScript number can hold. A rounded id would open someone else's lead.
    if (Number.isSafeInteger(value)) return String(value);
    throw new InvalidPayloadError(`${name} lost digits: parse the webhook body keeping large numbers as text`);
  }
  throw new InvalidPayloadError(`Facebook payload without a valid ${name}`);
}

/**
 * Lead ids inside a Meta "leadgen" webhook. One delivery can carry several.
 * Format: https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving
 */
export function readFacebookWebhook(payload: unknown): string[] {
  if (!isObject(payload) || payload.object !== "page" || !Array.isArray(payload.entry)) {
    throw new InvalidPayloadError('Not a Facebook Page webhook: expected object "page" with entries');
  }
  const ids = payload.entry.flatMap((entry: unknown) => {
    const changes: unknown = isObject(entry) ? entry.changes : undefined;
    if (!Array.isArray(changes)) return [];
    return changes.flatMap((change: unknown) =>
      isObject(change) && change.field === "leadgen" && isObject(change.value)
        ? [readId(change.value.leadgen_id, "leadgen_id")]
        : [],
    );
  });
  return [...new Set(ids)];
}

/** The webhook only brings ids. The answers come from GET /{leadgen_id}, in `field_data`. */
export function normalizeFacebookLead(lead: unknown, form: FormConfig): IncomingLead {
  if (!isObject(lead) || !Array.isArray(lead.field_data)) {
    throw new InvalidPayloadError("Facebook lead without field_data");
  }
  const answers: Record<string, unknown> = {};
  for (const item of lead.field_data as unknown[]) {
    if (isObject(item) && typeof item.name === "string") answers[item.name] = item.values;
  }
  const mapped = mapFields(answers, form);
  for (const name of ["ad_id", "form_id"]) {
    const value = toText(lead[name]);
    if (value !== "") mapped.extra[name] = value;
  }
  return { source: "facebook_lead_ads", externalId: readId(lead.id, "id"), ...mapped };
}
