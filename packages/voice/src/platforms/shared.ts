import { AppError, type RawRequest } from "@ai-agents/contracts";
import { z } from "zod";

/** Header names are matched without case. */
export const headerOf = (headers: RawRequest["headers"], name: string): string => {
  const wanted = name.toLowerCase();
  return Object.entries(headers).find(([key]) => key.toLowerCase() === wanted)?.[1] ?? "";
};

export function readBody<T>(platform: string, body: Uint8Array, schema: z.ZodType<T>): T {
  let read: unknown;
  try {
    read = JSON.parse(Buffer.from(body).toString("utf8"));
  } catch {
    throw new AppError("invalid_input", `The body of ${platform} is not JSON`);
  }
  return readAs(platform, read, schema);
}

export function readAs<T>(platform: string, value: unknown, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(value);
  // Only where it failed, never what it said: a call has names and phones.
  if (!parsed.success) throw new AppError("invalid_input", `The event of ${platform} is not valid at ${parsed.error.issues.map(({ path }) => path.join(".") || "(root)").join(", ")}`);
  return parsed.data;
}

export const badSignature = (platform: string): AppError => new AppError("unauthorized", `The signature of ${platform} is not valid`);

export function isoTime(milliseconds: number): string {
  const moment = new Date(milliseconds);
  if (Number.isNaN(moment.getTime())) throw new AppError("invalid_input", "The voice platform sent a time that does not exist");
  return moment.toISOString();
}

/** The tools of the engine, as `exportAssistant` receives them. */
export const exportedTools = z.array(z.object({ name: z.string().min(1), description: z.string(), inputSchema: z.record(z.string(), z.unknown()) }));

export const parametersOf = (inputSchema: Record<string, unknown>): Record<string, unknown> => {
  const { $schema: _, ...parameters } = inputSchema;
  return { type: "object", properties: {}, ...parameters };
};
