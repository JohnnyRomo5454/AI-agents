import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { problemText } from "../src/i18n/problems.ts";

/** Whatever a person of the panel can be told: its doors, and what is behind them. */
const SOURCES = [
  ...["auth", "limits", "routes", "team", "settings", "panel", "agents", "connections", "documents"].map((name) => `apps/server/src/http/${name}.ts`),
  "apps/server/src/flow/team.ts",
  "apps/server/src/passwords.ts",
  "packages/documents/src/review.ts",
  "packages/documents/src/read/index.ts",
  "packages/knowledge/src/read/index.ts",
];
const root = join(import.meta.dirname, "../../..");

describe("what the server says when something cannot be done", () => {
  it("is all in Spanish too", async () => {
    const texts = await Promise.all(SOURCES.map((path) => readFile(join(root, path), "utf8")));
    const messages = texts.flatMap((text) => [...text.matchAll(/new AppError\("[a-z_]+", "([^"]+)"|const CHANGED = "([^"]+)"/g)].map(([, written, changed]) => written ?? changed ?? ""));
    expect(messages.length).toBeGreaterThan(40);
    expect([...new Set(messages.filter((message) => problemText(message, "es") === message))]).toEqual([]);
  });

  it("keeps the name, the size or the field that it has inside", () => {
    expect(problemText("Ana Ruiz is attending this conversation", "es")).toBe("Ana Ruiz está atendiendo esta conversación");
    expect(problemText("The file is larger than 20 MB", "es")).toBe("El archivo pesa más de 20 MB");
    expect(problemText("The file is larger than 20 MB", "en")).toBe("The file is larger than 20 MB");
  });

  it("is shown as it came when it is not known", () => {
    expect(problemText("Something nobody translated", "es")).toBe("Something nobody translated");
  });
});
