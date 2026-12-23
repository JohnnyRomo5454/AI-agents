import type { Clock } from "@ai-agents/contracts";
import { systemClock } from "./clock.ts";
import { maskContacts, maskPhone } from "./contacts.ts";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
export type LogData = Record<string, unknown>;

export interface Logger {
  debug(message: string, data?: LogData): void;
  info(message: string, data?: LogData): void;
  warn(message: string, data?: LogData): void;
  error(message: string, data?: LogData): void;
  /** Same settings, with the scope appended ("engine" -> "engine:tools") and extra fields, such as `tenantId`, on every line. */
  child(scope: string, context?: LogData): Logger;
}

export interface LoggerOptions {
  scope?: string;
  /** Default "info". */
  level?: LogLevel;
  context?: LogData;
  /** Receives one JSON line. Defaults to stderr, so stdout stays clean for real output. */
  sink?: (line: string) => void;
  clock?: Clock;
  /** Exact values to hide wherever they appear. Defaults to the secrets found in process.env. */
  secrets?: readonly string[];
}

const REDACTED = "[REDACTED]";

const SENSITIVE_KEY =
  /(password|passwd|pwd|passphrase|secret|apikey|accesskey|privatekey|authorization|cookie|credential|jwt)/;
/** Counters such as `inputTokens: 120` are numbers and stay visible. */
const TOKEN_KEY = /tokens?$/;
const PHONE_KEY = /(phone|phonenumber|mobile|whatsapp|telefono|celular)$/;

const SENSITIVE_VALUES: readonly RegExp[] = [
  /\bBearer\s+[\w.~+/=-]{8,}/gi,
  // Must look like base64: "Basic cleaning" is a service, not a password.
  /\b[Bb]asic\s+(?=\S*(?:[\d=]|[a-z][A-Z]))[\w+/=-]{8,}/g,
  /\b(?:sk|pk|pat|xox[abprs]|ghp|github_pat)[-_][\w-]{10,}/g,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /\bAIza[\w-]{20,}/g,
  // password=..., "token: ..." or {"client_secret":"..."} written inside a text, such as the body of a failed request
  /(?<=(?:password|passwd|pwd|secret|api[-_ ]?key|token)\\?["']?\s?[=:]\s?\\?["']?)[^\s"'\\,;&}]+/gi,
  // Credentials in URLs: ?key=... and user:password@host
  /(?<=[?&](?:key|signature|sig)=)[^&\s"]+/gi,
  /(?<=:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/g,
];

/** Too short to replace safely: it would blank out unrelated text. */
const MIN_SECRET_LENGTH = 8;

const plainKey = (key: string): string => key.toLowerCase().replace(/[-_\s.]/g, "");

function isSensitive(key: string, value: unknown): boolean {
  if (value === undefined || value === null) return false;
  const name = plainKey(key);
  return SENSITIVE_KEY.test(name) || (TOKEN_KEY.test(name) && typeof value !== "number");
}

function secretsFromEnv(env: NodeJS.ProcessEnv): string[] {
  return Object.entries(env).flatMap(([key, value]) => (value && isSensitive(key, value) ? [value] : []));
}

/** The same secret looks different inside a URL and inside JSON text. */
const writtenForms = (secret: string): string[] => [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)];

/** Longest first: when one secret starts with another, replacing the short one would leave the rest visible. */
const usableSecrets = (secrets: readonly string[]): string[] => {
  const long = secrets.filter((secret) => secret.length >= MIN_SECRET_LENGTH && secret.isWellFormed());
  return [...new Set(long.flatMap(writtenForms))].sort((a, b) => b.length - a.length);
};

function redactText(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) out = out.replaceAll(secret, REDACTED);
  for (const pattern of SENSITIVE_VALUES) out = out.replace(pattern, REDACTED);
  return maskContacts(out);
}

/** Returns a JSON-safe copy with secrets replaced by [REDACTED], and emails and phones masked. */
export function redact(value: unknown, secrets: readonly string[] = []): unknown {
  return redactWith(value, usableSecrets(secrets));
}

function redactWith(value: unknown, secrets: readonly string[]): unknown {
  const ancestors = new Set<object>();

  const visitField = (key: string, item: unknown): unknown => {
    if (isSensitive(key, item)) return REDACTED;
    // Inside a phone field even a number, or a format we do not know, is a phone.
    if (PHONE_KEY.test(plainKey(key)) && (typeof item === "string" || typeof item === "number")) return maskPhone(String(item));
    return visit(item);
  };

  const visit = (current: unknown): unknown => {
    if (typeof current === "string") return redactText(current, secrets);
    if (typeof current === "bigint") return current.toString();
    if (typeof current === "function" || typeof current === "symbol") return undefined;
    if (typeof current !== "object" || current === null) return current;
    if (current instanceof Date) return Number.isNaN(current.getTime()) ? null : current.toISOString();
    if (current instanceof URL) return redactText(current.href, secrets);
    // Request bodies and files: long, unreadable, and they may carry anything.
    if (ArrayBuffer.isView(current) || current instanceof ArrayBuffer) return `[${current.byteLength} bytes]`;
    if (ancestors.has(current)) return "[Circular]";

    ancestors.add(current);
    try {
      if (Array.isArray(current)) return current.map(visit);
      if (current instanceof Map || current instanceof Headers) return visit(Object.fromEntries(current));
      if (current instanceof Set) return [...current].map(visit);

      const entries = Object.entries(current);
      if (current instanceof Error) {
        // name, message, stack and cause are not enumerable.
        const own = new Set(entries.map(([key]) => key));
        if (!own.has("name")) entries.unshift(["name", current.name]);
        entries.push(["message", current.message], ["stack", current.stack]);
        if (current.cause !== undefined) entries.push(["cause", current.cause]);
      }
      return Object.fromEntries(entries.map(([key, item]) => [redactText(key, secrets), visitField(key, item)]));
    } finally {
      ancestors.delete(current);
    }
  };

  return visit(value);
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const {
    scope = "app",
    level = "info",
    context = {},
    sink = (line) => process.stderr.write(`${line}\n`),
    clock = systemClock,
    secrets = secretsFromEnv(process.env),
  } = options;
  const hidden = usableSecrets(secrets);
  const minimum = LOG_LEVELS.indexOf(level);

  const write = (lineLevel: LogLevel, message: string, data?: LogData): void => {
    if (LOG_LEVELS.indexOf(lineLevel) < minimum) return;
    const head = { time: clock.now().toISOString(), level: lineLevel, scope, msg: redactText(message, hidden) };
    let line: string;
    try {
      const fields = redactWith({ ...context, ...data }, hidden) as LogData;
      // Head is spread twice: first to lead the line, last so data can never overwrite it.
      line = JSON.stringify({ ...head, ...fields, ...head });
    } catch {
      // A getter that throws must not turn a log line into an outage.
      line = JSON.stringify({ ...head, dataError: "The data of this line could not be written" });
    }
    sink(line);
  };

  return {
    debug: (message, data) => write("debug", message, data),
    info: (message, data) => write("info", message, data),
    warn: (message, data) => write("warn", message, data),
    error: (message, data) => write("error", message, data),
    child: (childScope, childContext) =>
      createLogger({
        scope: `${scope}:${childScope}`,
        level,
        context: { ...context, ...childContext },
        sink,
        clock,
        secrets,
      }),
  };
}
