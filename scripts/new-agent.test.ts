import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runEvals } from "@ai-agents/evals";
import { MockModel } from "@ai-agents/models";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAgent } from "./new-agent.ts";

const repo = resolve(import.meta.dirname, "..");
let root = "";
beforeEach(() => {
  // Inside the repository, so what is created finds the packages.
  mkdirSync(join(repo, ".data"), { recursive: true });
  root = mkdtempSync(join(repo, ".data/new-agent-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("createAgent", () => {
  it("creates an agent with the structure of all of them, that compiles, converses and passes its evals and the attacks", async () => {
    const files = createAgent(root, "front-desk");
    expect(files.map((file) => file.replace("agents/front-desk/", ""))).toEqual(
      expect.arrayContaining(["README.es.md", "README.md", "blueprint.ts", "demo.ts", "evals/cases.yaml", "evals/target.ts", "index.ts", "package.json", "test/tools.test.ts", "tools.ts"]),
    );
    for (const file of files) expect(readFileSync(join(root, file), "utf8"), file).not.toMatch(/\{\{|\}\}(?!`)/);

    writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ extends: "../../tsconfig.base.json", include: ["agents"] }));
    execFileSync(process.execPath, [join(repo, "node_modules/typescript/bin/tsc"), "-p", root], { encoding: "utf8", stdio: "pipe" });
    const said = execFileSync(process.execPath, [join(root, "agents/front-desk/demo.ts")], { encoding: "utf8" });
    expect(said).toContain("Your request is ready.");
    expect(said).toContain("a person is called: customer_asked");

    const printed: string[] = [];
    const code = await runEvals(["--agent", "front-desk"], {
      root,
      folders: ["agents/*/evals"],
      obedient: (fall) => MockModel.obedient(fall),
      load: (url) => import(url.startsWith("file:") ? url : pathToFileURL(url).href) as Promise<unknown>,
      print: (line) => printed.push(line),
    });
    expect(code, printed.join("\n")).toBe(0);
  }, 90_000);

  it("never overwrites an agent, and does not repeat the name of a package or an app", () => {
    createAgent(root, "front-desk");
    expect(() => createAgent(root, "front-desk")).toThrow("already exists");
    mkdirSync(join(root, "packages/guards"), { recursive: true });
    expect(() => createAgent(root, "guards")).toThrow("already exists");
  });

  it.each(["", "Desk", "../evil", "a/b", "-a", "a_b"])("rejects the name %j", (name) => {
    expect(() => createAgent(root, name)).toThrow("not a valid name");
  });
});
