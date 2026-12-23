import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readDescription, typeOf, writeTypes } from "../demo/types.ts";

describe("the types of the API", () => {
  it("are the ones that the server describes today", async () => {
    const written = await readFile(join(import.meta.dirname, "../src/api/types.ts"), "utf8");
    // When this fails: npm run api-types --workspace @ai-agents/panel
    expect(writeTypes(await readDescription())).toBe(written);
  }, 60_000);

  it("keep a list of two shapes a list", () => {
    const shapes = { anyOf: [{ type: "string" }, { type: "object", properties: {} }] };
    expect(typeOf({ type: "array", items: shapes })).toBe("(string | Record<string, never>)[]");
    expect(typeOf({ type: "array", items: { type: ["string", "null"] } })).toBe("(string | null)[]");
  });
});
