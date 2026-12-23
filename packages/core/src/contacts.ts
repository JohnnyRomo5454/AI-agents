/** Finds emails and phones inside free text: to hide them in logs and traces, or to keep them away from a model. */

/** Starts only where a word starts: trying from every letter of a long blob would take minutes. */
const EMAIL = /(?<![^\s@,;:<>()[\]"'=&/\\])[^\s@,;:<>()[\]"'=&/\\]+(?:@|%40)[^\s@,;:<>()[\]"'=&/\\]+\.\p{L}{2,}/giu;

/**
 * The first two groups only exist to be skipped: UUIDs and ISO dates have the shape of a phone.
 * A phone is 9 digits or more with the usual separators, or a local "555-0199".
 */
const PHONE =
  /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})|(\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?)|(?<![\p{L}\d])(?:\+?\(?\d[\d\s().-]{7,}\d|\d{3}[-. ]\d{4})(?![\p{L}\d])/giu;

const MIN_DIGITS = 9;
const LOCAL_PHONE = /^\d{3}[-. ]\d{4}$/;
const DECIMAL_NUMBER = /^\d+\.\d{1,2}$/;

function isPhone(found: string): boolean {
  if (LOCAL_PHONE.test(found)) return true;
  return found.replace(/\D/g, "").length >= MIN_DIGITS && !DECIMAL_NUMBER.test(found);
}

function replaceContacts(text: string, replace: { email: (found: string) => string; phone: (found: string) => string }): string {
  return text
    .replace(EMAIL, replace.email)
    .replace(PHONE, (found, uuid: string | undefined, date: string | undefined) =>
      uuid !== undefined || date !== undefined || !isPhone(found) ? found : replace.phone(found),
    );
}

/** The phones of a text, and where each one starts. */
export function findPhones(text: string): { text: string; at: number }[] {
  return [...text.matchAll(PHONE)].flatMap(({ 0: found, 1: uuid, 2: date, index }) =>
    uuid !== undefined || date !== undefined || !isPhone(found) ? [] : [{ text: found, at: index }],
  );
}

/** "laura@example.test" -> "l***@example.test": enough to follow a case, not enough to write to the person. */
export function maskEmail(email: string): string {
  // "%40" is how the @ travels in a URL.
  const at = email.search(/@|%40/);
  return at < 1 ? "***" : `${email.slice(0, 1)}***${email.slice(at)}`;
}

/** "+1 512 555 0199" -> "***0199". Short values are hidden whole. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length < 7 ? "***" : `***${digits.slice(-4)}`;
}

export const maskContacts = (text: string): string => replaceContacts(text, { email: maskEmail, phone: maskPhone });

/** The model does not need the contact data that people type to do its job. */
export const withoutContacts = (text: string): string =>
  replaceContacts(text, { email: () => "[email]", phone: () => "[phone]" });
