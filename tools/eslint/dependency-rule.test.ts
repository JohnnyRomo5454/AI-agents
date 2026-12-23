import { join } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { importProblem, type Workspaces } from "./dependency-rule.ts";

const root = join(import.meta.dirname, "../..");

const versions = (names: string[]) => Object.fromEntries(names.map((name) => [name, "*"]));

const workspace = (folder: string, level: number, dependencies: string[] = [], devDependencies: string[] = []) => ({
  folder,
  level,
  manifest: {
    name: `@ai-agents/${folder.split("/")[1]}`,
    exports: { ".": "./src/index.ts", "./testing": "./src/testing.ts" },
    dependencies: versions(dependencies),
    devDependencies: versions(devDependencies),
  },
});

/** Several of these folders do not exist yet: the rule is ready for them. */
const workspaces: Workspaces = {
  root: "/repo",
  list: [
    workspace("packages/contracts", 0, ["zod"]),
    workspace("packages/core", 1, ["@ai-agents/contracts", "zod"]),
    workspace("packages/models", 2, ["@ai-agents/contracts", "@ai-agents/core"]),
    workspace("packages/storage", 2, ["@ai-agents/contracts"], ["@ai-agents/models"]),
    workspace("agents/support", 3, ["@ai-agents/storage"]),
    workspace("agents/receptionist", 3),
    workspace("apps/server", 4, ["@ai-agents/support", "@ai-agents/storage"]),
  ],
  rootDependencies: new Set(["vitest"]),
};

const problem = (file: string, specifier: string) => importProblem(`/repo/${file}`, specifier, workspaces);

describe("importProblem", () => {
  it.each([
    ["packages/core/src/a.ts", "@ai-agents/contracts"],
    ["packages/models/src/a.ts", "@ai-agents/core"],
    ["packages/models/src/a.ts", "./mock/b.ts"],
    ["packages/models/src/a.ts", "node:crypto"],
    ["agents/support/src/a.ts", "@ai-agents/storage"],
    ["apps/server/src/a.ts", "@ai-agents/support"],
    ["packages/storage/test/a.test.ts", "@ai-agents/models/testing"],
    ["packages/storage/demo/demo.ts", "../src/index.ts"],
    ["packages/storage/evals/target.ts", "@ai-agents/models"],
    ["packages/storage/test/a.test.ts", "vitest"],
    ["scripts/a.ts", "@ai-agents/core"],
  ])("%s may import %s", (file, specifier) => {
    expect(problem(file, specifier)).toBeUndefined();
  });

  it.each([
    ["contracts using core", "packages/contracts/src/a.ts", "@ai-agents/core", "is below"],
    ["contracts using Node", "packages/contracts/src/a.ts", "node:crypto", "nothing but Zod"],
    ["core using a package", "packages/core/src/a.ts", "@ai-agents/models", "is below"],
    ["two packages of the same level", "packages/storage/src/a.ts", "@ai-agents/models", "same level"],
    ["two agents", "agents/support/src/a.ts", "@ai-agents/receptionist", "same level"],
    ["an agent using an app", "agents/support/src/a.ts", "@ai-agents/server", "is below"],
    ["a test using a higher level", "packages/core/test/a.test.ts", "@ai-agents/models", "is below"],
    ["an internal file by name", "packages/models/src/a.ts", "@ai-agents/core/src/retry.ts", "is internal"],
    ["an internal file by path", "packages/models/src/a.ts", "../../core/src/retry.ts", "reaches inside"],
    ["an internal file from a test", "packages/models/test/a.test.ts", "../../core/src/index.ts", "reaches inside"],
    ["an internal file from a script", "scripts/a.ts", "../packages/core/src/index.ts", "reaches inside"],
    ["a library nobody declared", "packages/models/src/a.ts", "zod", "not a dependency"],
    ["a test library in the product", "packages/models/src/a.ts", "vitest", "not a dependency"],
  ])("rejects %s", (_, file, specifier, reason) => {
    expect(problem(file, specifier)).toContain(reason);
  });
});

describe("the lint of this repository", () => {
  /** Lints `code` as if it were the content of a real file. */
  async function lint(file: string, code: string): Promise<(string | null)[]> {
    const [result] = await new ESLint({ cwd: root }).lintText(code, { filePath: join(root, file) });
    return (result?.messages ?? []).filter(({ severity }) => severity === 2).map(({ ruleId }) => ruleId);
  }

  it.each([
    'export * from "@ai-agents/models";\n',
    'export { MockModel } from "@ai-agents/models";\n',
    'import { MockModel } from "@ai-agents/models";\nexport const model = MockModel;\n',
    'export const models = await import("@ai-agents/models");\n',
    "export const models = await import(`@ai-agents/models`);\n",
    'const name = "@ai-agents/models";\nexport const models = (await import(name)) as unknown;\n',
    'export type Model = import("@ai-agents/models").MockModel;\n',
  ])("fails when core imports a higher package: %s", async (code) => {
    expect(await lint("packages/core/src/index.ts", code)).toContain("repo/dependency-rule");
  }, 30_000);

  it("only a script outside of the packages can import by a name that it finds", async () => {
    const code = "const name = process.argv[2] ?? \"\";\nexport const found = (await import(name)) as unknown;\n";
    expect(await lint("scripts/evals.ts", code)).toEqual([]);
    expect(await lint("packages/evals/src/index.ts", code)).toContain("repo/dependency-rule");
  }, 30_000);

  it("fails when an internal file is imported, and accepts the public entry", async () => {
    const file = "packages/models/src/index.ts";
    expect(await lint(file, 'export * from "../../core/src/index.ts";\n')).toEqual(["repo/dependency-rule"]);
    expect(await lint(file, 'export * from "@ai-agents/core";\n')).toEqual([]);
  }, 30_000);

  it("fails with the real clock, skipped tests and pending notes", async () => {
    expect(await lint("packages/core/src/index.ts", "export const now = Date.now();\n")).toEqual(["no-restricted-syntax"]);
    const skipped = 'import { it } from "vitest";\nit.skip("later", () => undefined);\n';
    expect(await lint("packages/core/test/cost.test.ts", skipped)).toEqual(["no-restricted-properties"]);
    expect(await lint("packages/core/src/index.ts", "// TODO: later\nexport {};\n")).toEqual(["no-warning-comments"]);
  }, 30_000);
});
