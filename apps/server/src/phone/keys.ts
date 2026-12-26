/** The keys of the phone of a business, and which of them its file asks for. */
import { AppError } from "@ai-agents/contracts";
import type { BusinessFile } from "./business-file.ts";

export const KEY_NAMES = [
  "RETELL_API_KEY",
  "VAPI_SECRET",
  "TELEGRAM_BOT_TOKEN",
  "RESEND_API_KEY",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "CAL_API_KEY",
  "CRM_WEBHOOK_SECRET",
] as const;
export type KeyName = (typeof KEY_NAMES)[number];
/** The file of the service account of Google. It is a key too. */
export const GOOGLE_FILE = "google.json";

export type Keys = Readonly<Partial<Record<KeyName | typeof GOOGLE_FILE, string>>>;

/** Whoever puts the same account in all the businesses writes it once, in the environment of the server. */
export function keysFrom(own: Readonly<Record<string, string | undefined>>, shared: Readonly<Record<string, string | undefined>> = {}): Keys {
  const value = (name: string): string => (own[name]?.trim() || shared[name]?.trim()) ?? "";
  return Object.fromEntries(KEY_NAMES.flatMap((name) => (value(name) === "" ? [] : [[name, value(name)]])));
}

export interface NeededKey {
  name: KeyName | typeof GOOGLE_FILE;
  /** The part of the file that asks for it. */
  for: string;
}

export function neededKeys({ line, notices, visits, texts, sheet, crm }: BusinessFile): NeededKey[] {
  const needed: NeededKey[] = [];
  const need = (what: string, ...names: NeededKey["name"][]): void => {
    for (const name of names) if (!needed.some((one) => one.name === name)) needed.push({ name, for: what });
  };
  need("line", line.platform === "retell" ? "RETELL_API_KEY" : "VAPI_SECRET");
  if (notices.telegram !== undefined) need("notices.telegram", "TELEGRAM_BOT_TOKEN");
  if (notices.email !== undefined) need("notices.email", "RESEND_API_KEY");
  if (notices.whatsapp !== undefined) need("notices.whatsapp", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID");
  if (visits !== undefined) need("visits.calendar", visits.calendar === "cal" ? "CAL_API_KEY" : GOOGLE_FILE);
  if (texts !== undefined) {
    if ("sms" in texts.by) need("texts.by.sms", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN");
    else need("texts.by.whatsapp", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID");
  }
  if (sheet !== undefined) need("sheet", GOOGLE_FILE);
  if (crm !== undefined) need("crm", "CRM_WEBHOOK_SECRET");
  return needed;
}

/** For the pieces that cannot work without it. `missingKeys` was looked at before. */
export function keyOf(keys: Keys, name: NeededKey["name"]): string {
  const value = keys[name];
  if (value === undefined) throw new AppError("invalid_input", `${name} is missing`);
  return value;
}

export const missingKeys = (file: BusinessFile, keys: Keys): NeededKey[] => neededKeys(file).filter(({ name }) => keys[name] === undefined);
