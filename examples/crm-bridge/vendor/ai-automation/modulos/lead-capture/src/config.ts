import { z } from "zod";

/** Every option has a default, so `{}` is a valid config. Unknown options are rejected: they are usually typos. */
const configSchema = z.strictObject({
  /** How to read phones written without a country code. */
  phone: z
    .strictObject({
      countryCode: z.string().regex(/^[1-9]\d{0,2}$/).default("1"),
      nationalLength: z.int().min(6).max(12).default(10),
    })
    .prefault({}),
  assignment: z
    .strictObject({
      /** Who takes turns. */
      roles: z.array(z.enum(["rep", "manager", "admin"])).min(1).default(["rep"]),
      /** Limits the turns to these users. Empty means everyone with the role. */
      userIds: z.array(z.string()).default([]),
    })
    .prefault({}),
  ai: z
    .strictObject({
      enabled: z.boolean().default(true),
      instructions: z
        .string()
        .default("hot = wants to act now, warm = interested but not in a hurry, cold = only looking"),
      /** Below this, the note asks a person to check the score. */
      minConfidence: z.number().min(0).max(1).default(0.5),
      timeoutMs: z.int().positive().default(10_000),
    })
    .prefault({}),
  hotLead: z
    .strictObject({
      createTask: z.boolean().default(true),
      dueInMinutes: z.int().positive().default(15),
    })
    .prefault({}),
  form: z
    .strictObject({
      /** Extra names your forms use for each field. They are added to the built-in ones. */
      fieldNames: z
        .partialRecord(
          z.enum(["firstName", "lastName", "fullName", "email", "phone", "company", "service", "message"]),
          z.array(z.string()),
        )
        .default({}),
      /** Hidden field that people never fill. If it has a value, the entry is spam. Empty turns it off. */
      honeypot: z.string().default(""),
    })
    .prefault({}),
});

export type LeadCaptureConfig = z.output<typeof configSchema>;

/** Validates the JSON and fills in the defaults. Throws a readable error. */
export function parseConfig(input: unknown = {}): LeadCaptureConfig {
  const result = configSchema.safeParse(input);
  if (!result.success) throw new Error(`Invalid lead-capture config:\n${z.prettifyError(result.error)}`);
  return result.data;
}
