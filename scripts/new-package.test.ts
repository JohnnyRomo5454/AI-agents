import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPackage } from "./new-package.ts";

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "new-package-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("createPackage", () => {
  it("writes the manifest, the public entry and a first test", () => {
    expect(createPackage(root, "agent-engine")).toEqual([
      join("packages", "agent-engine", "package.json"),
      join("packages", "agent-engine", "src/index.ts"),
      join("packages", "agent-engine", "test/index.test.ts"),
    ]);
    expect(JSON.parse(readFileSync(join(root, "packages/agent-engine/package.json"), "utf8"))).toMatchObject({
      name: "@ai-agents/agent-engine",
      private: true,
      type: "module",
      exports: { ".": "./src/index.ts" },
    });
  });

  it("never overwrites a package", () => {
    createPackage(root, "guards");
    expect(() => createPackage(root, "guards")).toThrow("already exists");
  });

  it.each(["", "Guards", "../evil", "a/b", "-a", "a_b"])("rejects the name %j", (name) => {
    expect(() => createPackage(root, name)).toThrow("not a valid name");
  });
});
