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
  /** To let a business connect its Google or QuickBooks: the app registered with each one, and where the panel is. */
  PUBLIC_URL: z.url().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  INTUIT_CLIENT_ID: z.string().optional(),
  INTUIT_CLIENT_SECRET: z.string().optional(),
  /** Where `npm run build:widget` leaves it. */
  WIDGET_FILE: z.string().default(fileURLToPath(new URL("../../widget/dist/widget.js", import.meta.url))),
  /** Where `npm run build --workspace @ai-agents/panel` leaves it. */
  PANEL_DIR: z.string().default(fileURLToPath(new URL("../../panel/dist", import.meta.url))),
});

export type Config = z.output<typeof configSchema>;

export function readConfig(env: Readonly<Record<string, string | undefined>> = process.env): Config {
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
  if (config.DATABASE_URL === undefined) {
    if (config.ROLE !== "all") throw new AppError("invalid_input", "Configuration: DATABASE_URL is missing. Separate server and worker processes share a database");
  } else if (config.SERVER_SECRET === undefined) {
    throw new AppError("invalid_input", "Configuration: SERVER_SECRET is missing. With a real database it must not change between starts");
  }
  return config;
}
