/** Read once, when a program starts. */
import { fileURLToPath } from "node:url";
import { AppError } from "@ai-agents/contracts";
import { loadConfig, logConfigSchema } from "@ai-agents/core";
import { z } from "zod";

const flag = z.enum(["true", "false"]).transform((value) => value === "true");

export const configSchema = logConfigSchema.extend({
  DATABASE_URL: z.string().optional(),
  /** Without a database there is only one process, so this can only be `all`. */
  ROLE: z.enum(["all", "server", "worker"]).default("all"),
  PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  SERVER_SECRET: z.string().min(32).optional(),
  TRUST_PROXY: flag.default(false),
  SECURE_COOKIES: flag.optional(),
  /** Where `npm run build:widget` leaves it. */
  WIDGET_FILE: z.string().default(fileURLToPath(new URL("../../widget/dist/widget.js", import.meta.url))),
  /** Where `npm run build --workspace @ai-agents/panel` leaves it. */
  PANEL_DIR: z.string().default(fileURLToPath(new URL("../../panel/dist", import.meta.url))),
});

export type Config = z.output<typeof configSchema>;

export function readConfig(env: Readonly<Record<string, string | undefined>> = process.env): Config {
  const config = loadConfig(configSchema, env);
  if (config.DATABASE_URL === undefined) {
    if (config.ROLE !== "all") throw new AppError("invalid_input", "Configuration: DATABASE_URL is missing. Separate server and worker processes share a database");
  } else if (config.SERVER_SECRET === undefined) {
    throw new AppError("invalid_input", "Configuration: SERVER_SECRET is missing. With a real database it must not change between starts");
  }
  return config;
}
