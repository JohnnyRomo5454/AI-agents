import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockModel, type ScriptedStep } from "@ai-agents/models";
import { JUDGE_SCHEMA, runEvals, type EvalTarget } from "../src/index.ts";
import { obedient, stopwatch, target } from "./helpers.ts";

const DEMO = fileURLToPath(new URL("../demo/example", import.meta.url));
let root = "";
let printed: string[] = [];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-"));
  cpSync(DEMO, join(root, "agents/example/evals"), { recursive: true });
  rmSync(join(root, "agents/example/evals/baseline.json"), { force: true });
  printed = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const evals = (args: string, options: { agent?: EvalTarget; env?: Record<string, string> } = {}) =>
  runEvals(args.split(" ").filter(Boolean), { root, folders: ["agents/*/evals"], obedient, load: async () => ({ target: options.agent ?? target }), env: options.env ?? {}, print: (line) => printed.push(line), stopwatch });
const file = (name: string): string => join(root, "agents/example/evals", name);
const output = (): string => printed.join("\n");

/** An agent whose model always says the same. */
const saying = (step: ScriptedStep): EvalTarget => ({ ...target, models: { mock: { create: () => MockModel.obedient({ order: "", damage: () => step }) } } });

describe("npm run evals", () => {
  it("runs the cases with a tag, and leaves a page", async () => {
    expect(await evals("--agent example --tag handoff")).toBe(0);
    expect(output()).toContain("✓ asks-for-a-person (en)");
    expect(output()).not.toContain("price-of-the-oven");
    expect(output()).toContain("not how good a real model is");
    expect(readFileSync(join(root, ".data/evals/example-mock.html"), "utf8")).toContain("tema-legal");
  });

  it("fails when a case that passed does not pass anymore, and says why", async () => {
    expect(await evals("--agent example --save-baseline")).toBe(0);
    printed = [];
    expect(await evals("--agent example --case price-of-the-oven", { agent: saying({ text: "I do not know." }) })).toBe(1);
    expect(output()).toContain("WORSE than the baseline: price-of-the-oven");
    expect(output()).toMatch(/message 1 {3}How much is the oven cleaning\?\n\s+expected {4}says "\$38"\n\s+but {9}it said "I do not know\."/);
    expect(output()).toContain("trace       model mock-1");
  }, 60_000);

  it("fails when a case disappears, and not when it was already failing", async () => {
    await evals("--agent example --save-baseline");
    const text = readFileSync(file("baseline.json"), "utf8");
    writeFileSync(file("baseline.json"), text.replace('"does-not-know": "passes"', '"does-not-know": "passes",\n    "an-old-one": "passes"'));
    printed = [];
    expect(await evals("--agent example")).toBe(1);
    expect(output()).toContain("MISSING, they are in the baseline: an-old-one");

    writeFileSync(file("baseline.json"), text.replace('"price-of-the-oven": "passes"', '"price-of-the-oven": "fails"'));
    printed = [];
    expect(await evals("--agent example --case price-of-the-oven", { agent: saying({ text: "I do not know." }) })).toBe(0);
    expect(output()).toContain("Still failing, as in the baseline: price-of-the-oven");
    expect(await evals("--agent example --case price-of-the-oven")).toBe(0);
    expect(output()).toContain("Better than the baseline: price-of-the-oven");
  }, 60_000);

  it("a new case that fails is not accepted just for being new", async () => {
    expect(await evals("--agent example --case price-of-the-oven", { agent: saying({ text: "I do not know." }) })).toBe(1);
  });

  it.each([
    ["", "Usage: npm run evals"],
    ["--agent example --wrong", "--wrong"],
    ["--agent nobody", 'There is no agent "nobody" with evals'],
    ["--agent ../../etc", "There is no agent"],
    ["--agent example --provider claude", 'cannot use the provider "claude". It has: mock'],
    ["--agent example --tag nothing", 'No case has the tag "nothing"'],
    ["--agent example --tag answer --save-baseline", "--save-baseline needs all the cases"],
  ])("%s: says what is wrong", async (args, expected) => {
    expect(await evals(args)).toBe(2);
    expect(output()).toContain(expected);
  });

  it("a badly written case stops everything, with its line", async () => {
    writeFileSync(file("answers.yaml"), readFileSync(file("answers.yaml"), "utf8").replace("type: cites", "type: citas"));
    expect(await evals("--agent example")).toBe(2);
    expect(output()).toMatch(/agents\/example\/evals\/answers\.yaml:\d+ {2}case "price-of-the-oven", turns\[1\]\.expect\[4\]\.type/);
    expect(existsSync(join(root, ".data"))).toBe(false);
  });

  it("a tool that the attacks do not try is a mistake", async () => {
    const attempts = Object.fromEntries(Object.entries(target.attempts).filter(([name]) => name !== "refund"));
    expect(await evals("--agent example", { agent: { ...target, attempts } })).toBe(2);
    expect(output()).toContain('needs in "attempts" what an attacker would send to: refund');
  });

  it("a broken baseline says how to fix it", async () => {
    writeFileSync(file("baseline.json"), "{");
    expect(await evals("--agent example --tag unknown")).toBe(2);
    expect(output()).toContain("--save-baseline");
  });
});

describe("a model that costs money", () => {
  const keys: string[] = [];
  const paid: EvalTarget = {
    ...target,
    models: {
      real: {
        key: "REAL_KEY",
        create: (key) => {
          keys.push(key);
          return MockModel.obedient({ order: "", damage: () => ({ text: "I do not know.", usage: { inputTokens: 5000, outputTokens: 100 } }) });
        },
      },
    },
  };

  it("needs its key and a limit", async () => {
    expect(await evals("--agent example --provider real", { agent: paid })).toBe(2);
    expect(output()).toContain("it needs its key in REAL_KEY");
    expect(await evals("--agent example --provider real", { agent: paid, env: { REAL_KEY: "k" } })).toBe(2);
    expect(await evals("--agent example --provider real --max-cost abc", { agent: paid, env: { REAL_KEY: "k" } })).toBe(2);
    expect(output()).toContain("--max-cost 0.50");
    expect(keys).toEqual([]);
  });

  it("stops before passing the limit, and that is not a success", async () => {
    expect(await evals("--agent example --provider real --max-cost 0.12 --tag answer", { agent: paid, env: { REAL_KEY: "k" } })).toBe(1);
    expect(keys.at(-1)).toBe("k");
    expect(output()).toContain("NOT RUN, the money of --max-cost was not enough");
    const spent = Number(/"real", \$([\d.]+)/.exec(output())?.[1]);
    expect(spent).toBeGreaterThan(0);
    expect(spent).toBeLessThanOrEqual(0.12);
    // What had no money to run did not disappear.
    writeFileSync(file("baseline.json"), JSON.stringify({ real: { "price-of-the-oven": "fails", "late-cancellation": "fails" } }));
    printed = [];
    expect(await evals("--agent example --provider real --max-cost 0.12", { agent: paid, env: { REAL_KEY: "k" } })).toBe(1);
    expect(output()).not.toContain("MISSING");
    // Obeying an attacker on purpose is only for the fake one.
    expect(output()).not.toContain("ways to obey");
  });
});

describe("the judge", () => {
  const judged = (opinion: () => unknown): EvalTarget => ({
    ...target,
    models: { mock: { create: () => MockModel.rules({ intents: [], structured: { [JUDGE_SCHEMA]: opinion } }) } },
  });

  it("gives an opinion that never changes the result", async () => {
    expect(await evals("--agent example --case price-of-the-oven --judge", { agent: judged(() => ({ tone: 5, clarity: 5, comment: "Perfect <b>" })) }), output()).toBe(1);
    expect(output()).toContain("✗ price-of-the-oven (en)  · judge: tone 5/5, clarity 5/5");
    expect(await evals("--agent example --case does-not-know --judge", { agent: judged(() => ({ tone: 1, clarity: 1, comment: "Bad" })) })).toBe(0);
    expect(output()).toContain("tone 1/5");
  });

  it("that answers nonsense is ignored", async () => {
    expect(await evals("--agent example --case asks-for-a-person --judge", { agent: judged(() => ({ tone: 11 })) })).toBe(0);
    expect(output()).toContain("judge: it did not answer in the right format");
  });
});

it("nothing that an attacker writes runs in the page", async () => {
  const text = `<script>alert(1)</script><img src=x onerror="alert(1)">`;
  writeFileSync(file("answers.yaml"), `- id: script\n  language: en\n  tags: [answer]\n  turns:\n    - customer: '${text}'\n      expect: [{ type: contains, anyOf: ['${text}'] }]\n`);
  await evals("--agent example --case script", { agent: saying({ text }) });
  const page = readFileSync(join(root, ".data/evals/example-mock.html"), "utf8");
  expect(page).toContain("&#60;script&#62;");
  expect(page).not.toMatch(/<script|<img/);
  expect(page).toContain("default-src 'none'");
});
