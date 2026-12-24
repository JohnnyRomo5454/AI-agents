export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogData = Record<string, unknown>;

export interface Logger {
  debug(message: string, data?: LogData): void;
  info(message: string, data?: LogData): void;
  warn(message: string, data?: LogData): void;
  error(message: string, data?: LogData): void;
  /** Same settings, with the scope appended ("crm" -> "crm:hubspot") and extra fields on every line. */
  child(scope: string, context?: LogData): Logger;
}

export interface LoggerOptions {
  scope?: string;
  /** Defaults to LOG_LEVEL, then "info". */
  level?: LogLevel;
  context?: LogData;
  /** Receives one JSON line. Defaults to stderr, so stdout stays clean for real output. */
  sink?: (line: string) => void;
  now?: () => Date;
  /** Exact values to hide wherever they appear. Defaults to the secrets found in process.env. */
  secrets?: readonly string[];
}

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const REDACTED = "[REDACTED]";

const SENSITIVE_KEY =
  /(password|passwd|pwd|passphrase|secret|apikey|accesskey|privatekey|authorization|cookie|credential|jwt)/;
/** Counters such as `inputTokens: 120` are numbers and stay visible. */
const TOKEN_KEY = /tokens?$/;

const SENSITIVE_VALUES: readonly RegExp[] = [
  /\b(?:Bearer|Basic)\s+[\w.~+/=-]{8,}/gi,
  /\b(?:sk|pk|pat|xox[abprs]|ghp|github_pat)[-_][\w-]{10,}/g,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /\bAIza[\w-]{20,}/g,
  // password=... or "token: ..." written inside a sentence
  /(?<=\b(?:password|passwd|pwd|secret|api[-_ ]?key|token)\s?[=:]\s?)[^\s"',;&]+/gi,
  // Credentials in URLs: ?api_key=... and user:password@host
  /(?<=[?&](?:api_?key|access_token|token|key|secret|signature)=)[^&\s"]+/gi,
  /(?<=:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/g,
];

/** Too short to replace safely: it would blank out unrelated text. */
const MIN_SECRET_LENGTH = 8;

function isSensitive(key: string, value: unknown): boolean {
  if (value === undefined || value === null) return false;
  const name = key.toLowerCase().replace(/[-_\s.]/g, "");
  return SENSITIVE_KEY.test(name) || (TOKEN_KEY.test(name) && typeof value !== "number");
}

function secretsFromEnv(env: NodeJS.ProcessEnv): string[] {
  return Object.entries(env).flatMap(([key, value]) => (value && isSensitive(key, value) ? [value] : []));
}

function redactText(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= MIN_SECRET_LENGTH) out = out.replaceAll(secret, REDACTED);
  }
  for (const pattern of SENSITIVE_VALUES) out = out.replace(pattern, REDACTED);
  return out;
}

/** Returns a JSON-safe copy with secrets replaced by [REDACTED]. */
export function redact(value: unknown, secrets: readonly string[] = []): unknown {
  const ancestors = new Set<object>();

  const visit = (current: unknown): unknown => {
    if (typeof current === "string") return redactText(current, secrets);
    if (typeof current === "bigint") return current.toString();
    if (typeof current === "function" || typeof current === "symbol") return undefined;
    if (typeof current !== "object" || current === null) return current;
    if (current instanceof Date) return Number.isNaN(current.getTime()) ? null : current.toISOString();
    if (ancestors.has(current)) return "[Circular]";

    ancestors.add(current);
    try {
      if (Array.isArray(current)) return current.map(visit);
      if (current instanceof Map) return visit(Object.fromEntries(current));
      if (current instanceof Set) return [...current].map(visit);

      const entries = Object.entries(current);
      if (current instanceof Error) {
        // name, message, stack and cause are not enumerable.
        entries.unshift(["name", current.name], ["message", current.message], ["stack", current.stack]);
        if (current.cause !== undefined) entries.push(["cause", current.cause]);
      }
      return Object.fromEntries(
        entries.map(([key, item]) => [
          key,
          isSensitive(key, item) ? REDACTED : visit(item),
        ]),
      );
    } finally {
      ancestors.delete(current);
    }
  };

  return visit(value);
}

function levelFromEnv(): LogLevel {
  const raw = process.env.LOG_LEVEL?.trim().toLowerCase();
  return raw !== undefined && Object.hasOwn(LEVELS, raw) ? (raw as LogLevel) : "info";
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const {
    scope = "app",
    level = levelFromEnv(),
    context = {},
    sink = (line) => process.stderr.write(`${line}\n`),
    now = () => new Date(),
    secrets = secretsFromEnv(process.env),
  } = options;

  const write = (lineLevel: LogLevel, message: string, data?: LogData): void => {
    if (LEVELS[lineLevel] < LEVELS[level]) return;
    const fields = redact({ ...context, ...data }, secrets) as LogData;
    const head = { time: now().toISOString(), level: lineLevel, scope, msg: redactText(message, secrets) };
    // Head is spread twice: first to lead the line, last so data can never overwrite it.
    sink(JSON.stringify({ ...head, ...fields, ...head }));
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
        now,
        secrets,
      }),
  };
}
