/** Read once, when a program starts. */
import { fileURLToPath } from "node:url";
import { AppError } from "@ai-agents/contracts";
import { loadConfig, logConfigSchema } from "@ai-agents/core";
import { API_KEY_VARIABLES, PROVIDER_NAMES } from "@ai-agents/models";
import { z } from "zod";

const flag = z.enum(["true", "false"]).transform((value) => value === "true");

/** One name, or several to try in order, as `claude,openai`. */
const providers = z
  .string()
  .default("mock")
  .transform((value) => value.split(",").map((name) => name.trim()))
  .pipe(z.array(z.enum(["mock", ...PROVIDER_NAMES])));

export const configSchema = logConfigSchema.extend({
  DATABASE_URL: z.string().optional(),
  /** Connections to the database of each process. All of them together must fit in `max_connections` of Postgres. */
  DATABASE_POOL: z.coerce.number().int().min(1).max(200).default(10),
  /** Messages that each worker answers at once. Most of that time is spent waiting for the model. */
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(500).default(50),
  /** Where a process with only the worker answers /health and /ready. The server already has them on PORT. */
  HEALTH_PORT: z.coerce.number().int().min(0).max(65_535).optional(),
  /** The OpenTelemetry collector to send numbers and traces to, with OTLP over HTTP. Without it, nothing is sent. */
  OTEL_EXPORTER_OTLP_ENDPOINT: z.url().optional(),
  /** Without a database there is only one process, so this can only be `all`. */
  ROLE: z.enum(["all", "server", "worker"]).default("all"),
  PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  SERVER_SECRET: z.string().min(32).optional(),
  TRUST_PROXY: flag.default(false),
  SECURE_COOKIES: flag.optional(),
  /** The language model. Embeddings stay with the fake one: a real one needs its own measured search numbers. */
  MODEL_PROVIDER: providers,
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  /** Hears the voice messages of the customers: the address of a whisper.cpp server, as http://ears:8080/inference. Without it, they are asked to write. */
  TRANSCRIBER_URL: z.url({ protocol: /^https?$/ }).optional(),
  /** To let a business connect its Google or QuickBooks: the app registered with each one, and where the panel is. */
  PUBLIC_URL: z.url().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  INTUIT_CLIENT_ID: z.string().optional(),
  INTUIT_CLIENT_SECRET: z.string().optional(),
  /** The businesses whose phone this server answers: a folder for each one (docs/phone.md). Without it, none. */
  BUSINESSES_DIR: z.string().optional(),
  /** `no`: this server answers none, although the folder is there. */
  ANSWER_PHONES: z.enum(["yes", "no"], { error: 'write "yes" or "no"' }).optional(),
  /** Where whoever runs the server is told of what fails: a bot of Telegram and a chat. Without them, only in the log. */
  OPERATOR_TELEGRAM_BOT_TOKEN: z.string().optional(),
  OPERATOR_TELEGRAM_CHAT_ID: z.string().regex(/^-?\d+$/, "it is a number").optional(),
  /** Where `npm run build:widget` leaves it. */
  WIDGET_FILE: z.string().default(fileURLToPath(new URL("../../widget/dist/widget.js", import.meta.url))),
  /** Where `npm run build --workspace @ai-agents/panel` leaves it. */
  PANEL_DIR: z.string().default(fileURLToPath(new URL("../../panel/dist", import.meta.url))),
});

export type Config = z.output<typeof configSchema>;

/** How many letters are missing, left over, changed or swapped with the next one. */
function distance(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const above = rows[i - 1] ?? [];
      let best = Math.min((above[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (above[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, (rows[i - 2]?.[j - 2] ?? 0) + 1);
      row.push(best);
    }
    rows.push(row);
  }
  return rows[a.length]?.[b.length] ?? 0;
}

/**
 * A variable with its name written wrong is a variable left out, and a program that starts without it does something
 * else than what was asked. Only names close to one of ours that is missing: the system has many of its own, and two
 * letters of difference are only told apart in the long ones (DATABASE_PORT is not DATABASE_POOL written wrong).
 */
function refuseMisspelled(env: Readonly<Record<string, string | undefined>>): void {
  const known = Object.keys(configSchema.shape);
  const missing = known.filter((name) => name.length >= 6 && (env[name]?.trim() ?? "") === "");
  for (const name of Object.keys(env)) {
    if (known.includes(name)) continue;
    const wanted = missing.find((one) => distance(name.toUpperCase(), one) <= (one.length >= 14 ? 2 : 1));
    if (wanted !== undefined) throw new AppError("invalid_input", `Configuration: ${name} is not a variable of this program. Is it ${wanted}, written wrong?`);
  }
}

export function readConfig(env: Readonly<Record<string, string | undefined>> = process.env): Config {
  refuseMisspelled(env);
  const config = loadConfig(configSchema, env);
  if (config.MODEL_PROVIDER.includes("mock") && config.MODEL_PROVIDER.length > 1) {
    throw new AppError("invalid_input", "Configuration: MODEL_PROVIDER cannot mix the fake model with a real one");
  }
  for (const name of PROVIDER_NAMES) {
    const variable = API_KEY_VARIABLES[name] as "ANTHROPIC_API_KEY" | "OPENAI_API_KEY" | "GEMINI_API_KEY";
    if (config.MODEL_PROVIDER.includes(name) && config[variable] === undefined) {
      throw new AppError("invalid_input", `Configuration: ${variable} is missing. MODEL_PROVIDER asks for ${name}`);
    }
  }
  const pairs = [
    ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
    ["INTUIT_CLIENT_ID", "INTUIT_CLIENT_SECRET"],
  ] as const;
  for (const [id, secret] of pairs) {
    if ((config[id] === undefined) !== (config[secret] === undefined)) throw new AppError("invalid_input", `Configuration: ${id} and ${secret} go together`);
    if (config[id] !== undefined && config.PUBLIC_URL === undefined) throw new AppError("invalid_input", `Configuration: PUBLIC_URL is missing. ${id} needs it to bring the person back`);
  }
  if ((config.OPERATOR_TELEGRAM_BOT_TOKEN === undefined) !== (config.OPERATOR_TELEGRAM_CHAT_ID === undefined)) {
    throw new AppError("invalid_input", "Configuration: OPERATOR_TELEGRAM_BOT_TOKEN and OPERATOR_TELEGRAM_CHAT_ID go together");
  }
  if (config.DATABASE_URL === undefined) {
    if (config.ROLE !== "all") throw new AppError("invalid_input", "Configuration: DATABASE_URL is missing. Separate server and worker processes share a database");
  } else if (config.SERVER_SECRET === undefined) {
    throw new AppError("invalid_input", "Configuration: SERVER_SECRET is missing. With a real database it must not change between starts");
  }
  return config.ANSWER_PHONES === "no" ? { ...config, BUSINESSES_DIR: undefined } : config;
}
