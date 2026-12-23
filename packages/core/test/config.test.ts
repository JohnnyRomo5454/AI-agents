import { AppError } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { loadConfig } from "../src/index.ts";

const schema = z.object({
  DATABASE_URL: z.url(),
  WEBHOOK_SECRET: z.string().min(16),
  PORT: z.coerce.number().int().default(3000),
});

function problem(env: Record<string, string | undefined>): string {
  try {
    loadConfig(schema, env);
  } catch (error) {
    if (error instanceof AppError) return error.message;
    throw error;
  }
  return "no error";
}

describe("loadConfig", () => {
  it("returns typed values and defaults, and ignores the rest of the environment", () => {
    const env = { DATABASE_URL: "postgres://db.test/app", WEBHOOK_SECRET: "0123456789abcdef", HOME: "/root" };
    expect(loadConfig(schema, env)).toEqual({
      DATABASE_URL: "postgres://db.test/app",
      WEBHOOK_SECRET: "0123456789abcdef",
      PORT: 3000,
    });
  });

  it("names every missing variable at once, and a blank one is missing", () => {
    expect(problem({ WEBHOOK_SECRET: "  " })).toBe("Configuration: DATABASE_URL is missing; WEBHOOK_SECRET is missing");
  });

  it("says which one is wrong without showing its value", () => {
    const message = problem({ DATABASE_URL: "postgres://db.test/app", WEBHOOK_SECRET: "hunter2", PORT: "many" });
    expect(message).toContain("WEBHOOK_SECRET is not valid");
    expect(message).toContain("PORT is not valid");
    expect(message).not.toMatch(/hunter2|many/);
  });
});
