import { AppError } from "@ai-agents/contracts";
import { z } from "zod";
import { LOG_LEVELS } from "./logger.ts";

/** What every program of the repository reads. Extend it with the variables of each one. */
export const logConfigSchema = z.object({ LOG_LEVEL: z.enum(LOG_LEVELS).default("info") });

/**
 * Reads the configuration once, when the program starts, and fails there with every problem at the same time.
 * A blank variable counts as missing: `KEY=` is how an unfilled .env looks. Values never appear in the error.
 */
export function loadConfig<Schema extends z.ZodType>(
  schema: Schema,
  env: Readonly<Record<string, string | undefined>> = process.env,
): z.output<Schema> {
  const filled = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ""));
  const result = schema.safeParse(filled);
  if (result.success) return result.data;

  const problems = new Set(
    result.error.issues.map((issue) => {
      const [variable] = issue.path;
      if (variable === undefined) return issue.message;
      const name = String(variable);
      return Object.hasOwn(filled, name) ? `${name} is not valid (${issue.message})` : `${name} is missing`;
    }),
  );
  throw new AppError("invalid_input", `Configuration: ${[...problems].join("; ")}`);
}
