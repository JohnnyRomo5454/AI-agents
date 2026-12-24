/** Lowercases and trims. Returns undefined when it does not look like an email. */
export function normalizeEmail(raw: string | null | undefined): string | undefined {
  const email = raw?.trim().toLowerCase().replace(/^mailto:/, "");
  return email && /^[^\s@,;<>()"]+@[^\s@,;<>()".]+(\.[^\s@,;<>()".]+)+$/.test(email) ? email : undefined;
}

export interface PhoneOptions {
  /** Country calling code for numbers written without one. Default "1" (US and Canada). */
  countryCode?: string;
  /** Digits of a national number in that country. Default 10. */
  nationalLength?: number;
}

/**
 * Converts a phone to E.164 (+15125550101). Returns undefined when it cannot be done without guessing.
 * It checks length, not whether the number exists.
 */
export function normalizePhone(raw: string | null | undefined, options: PhoneOptions = {}): string | undefined {
  const { countryCode = "1", nationalLength = 10 } = options;
  if (!raw) return undefined;

  const text = raw
    .trim()
    .replace(/^(?:tel|whatsapp):/i, "")
    .replace(/\([^\d()]*\)/g, "") // "(cell)", "(casa)"
    .replace(/\s*(?:ext\.?|extension|x|#)\s*\d+$/i, "");
  // Letters mean this is not just a phone ("call me at...", "n/a").
  if (/\p{L}/u.test(text)) return undefined;

  const international = /^\s*(?:\+|00)/.test(text);
  if (international) {
    // "+44 (0)20 ..." writes a trunk zero that is never dialed from abroad.
    const digits = text.replace(/\(0\)/g, "").replace(/\D/g, "").replace(/^00/, "");
    // +1 numbers always have 10 more digits; other countries vary.
    const valid = digits.startsWith("1") ? /^1\d{10}$/ : /^[2-9]\d{7,14}$/;
    return valid.test(digits) ? `+${digits}` : undefined;
  }

  const digits = text.replace(/\D/g, "");
  if (digits.length === nationalLength) return `+${countryCode}${digits}`;
  if (digits.length === countryCode.length + nationalLength && digits.startsWith(countryCode)) return `+${digits}`;
  return undefined;
}
