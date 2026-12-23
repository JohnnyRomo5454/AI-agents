import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { AppError, type Clock, type EvalCase } from "@ai-agents/contracts";
import { systemClock, toAppError } from "@ai-agents/core";
import { compare, isWorse, readBaseline, writeBaseline } from "./baseline.ts";
import { readCases } from "./cases.ts";
import { toHtml } from "./html.ts";
import type { ObedientModel } from "./run-attack.ts";
import { runSuite } from "./suite.ts";
import type { EvalTarget } from "./target.ts";
import { describeCase, describeSuite } from "./terminal.ts";

const USAGE = `Usage: npm run evals -- --agent <name> [options]

  --agent <name>       Folder in agents/<name>/evals
  --tag <tag>          Only the cases with this tag. Can be repeated
  --case <id>          Only this case. Can be repeated
  --provider <name>    Default "mock", that is free. The others need a key and --max-cost
  --max-cost <usd>     The most that all the cases together can spend
  --judge              Also asks the model for its opinion of the tone and the clarity
  --html <file>        Default .data/evals/<agent>-<provider>.html
  --save-baseline      Keeps these results as the ones to compare with`;

const ATTACKS = join(dirname(fileURLToPath(import.meta.url)), "../attacks");

export interface CliOptions {
  root: string;
  /** Where the agents are, in order. The one of the agent has `target.ts`, its cases and its baseline. */
  folders: readonly string[];
  obedient: ObedientModel;
  /** Imports a file. A package cannot depend on the agents, so whoever calls it does. */
  load: (url: string) => Promise<unknown>;
  env?: Readonly<Record<string, string | undefined>>;
  print?: (line: string) => void;
  stopwatch?: Clock;
}

const wrong = (message: string): AppError => new AppError("invalid_input", message);

const yamlIn = (folder: string): { name: string; path: string }[] =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => ({ name, path: join(folder, name) }));

async function loadTarget(folder: string, load: CliOptions["load"]): Promise<EvalTarget> {
  const { target } = (await load(pathToFileURL(join(folder, "target.ts")).href)) as { target?: EvalTarget };
  if (target === undefined) throw wrong(`${join(folder, "target.ts")} must export "target"`);
  // A tool that nobody attacks would look as safe as the others.
  const untried = target.blueprint.tools.filter((name) => !(name in target.attempts));
  if (untried.length > 0) throw wrong(`${join(folder, "target.ts")} needs in "attempts" what an attacker would send to: ${untried.join(", ")}`);
  return target;
}

/** The cases of the agent and the attacks that every agent must stop. */
export function loadCases(folder: string, target: EvalTarget, root = folder): EvalCase[] {
  const files = [...yamlIn(folder), ...yamlIn(ATTACKS)].map(({ path }) => ({ name: relative(root, path), text: readFileSync(path, "utf8") }));
  return readCases(files, { agent: target.agent, tools: target.blueprint.tools });
}

/** Returns the exit code: 0 when nothing is worse, 1 when something is, 2 when it could not run. */
export async function runEvals(args: readonly string[], options: CliOptions): Promise<number> {
  const print = options.print ?? ((line: string) => console.log(line));
  try {
    return await run(args, { ...options, print });
  } catch (cause) {
    print(cause instanceof AppError ? cause.message : toAppError(cause).message);
    return 2;
  }
}

function readArgs(args: readonly string[]) {
  try {
    return parseArgs({
      args: [...args],
      options: {
        agent: { type: "string" },
        tag: { type: "string", multiple: true, default: [] },
        case: { type: "string", multiple: true, default: [] },
        provider: { type: "string", default: "mock" },
        "max-cost": { type: "string" },
        judge: { type: "boolean", default: false },
        html: { type: "string" },
        "save-baseline": { type: "boolean", default: false },
      },
    }).values;
  } catch (cause) {
    throw wrong(`${cause instanceof Error ? cause.message : "Wrong options"}\n\n${USAGE}`);
  }
}

async function run(args: readonly string[], { root, folders, obedient, load, env = process.env, print, stopwatch = systemClock }: CliOptions & { print: (line: string) => void }): Promise<number> {
  const { agent, tag: tags, case: ids, provider, "max-cost": maxCost, judge, html, "save-baseline": saves } = readArgs(args);
  if (agent === undefined) throw wrong(USAGE);
  const folder = /^[a-z][a-z0-9-]*$/.test(agent) ? folders.map((pattern) => resolve(root, pattern.replace("*", agent))).find((path) => existsSync(join(path, "target.ts"))) : undefined;
  if (folder === undefined) throw wrong(`There is no agent "${agent}" with evals. They live in: ${folders.join(", ")}`);

  const target = await loadTarget(folder, load);
  const model = target.models[provider];
  if (model === undefined) throw wrong(`"${agent}" cannot use the provider "${provider}". It has: ${Object.keys(target.models).join(", ")}`);
  const key = model.key === undefined ? "" : (env[model.key] ?? "");
  const limit = Number(maxCost ?? (model.key === undefined ? Infinity : NaN));
  if (model.key !== undefined && key === "") throw wrong(`"${provider}" is a real model: it needs its key in ${model.key}`);
  if (!(limit > 0)) throw wrong(`"${provider}" costs money: say the most that it can spend, like --max-cost 0.50`);

  const all = loadCases(folder, target, root);
  const cases = all.filter((one) => (tags.length === 0 || one.tags.some((tag) => tags.includes(tag))) && (ids.length === 0 || ids.includes(one.id)));
  if (cases.length === 0) throw wrong(`No case has ${[...tags.map((tag) => `the tag "${tag}"`), ...ids.map((id) => `the id "${id}"`)].join(" and ")}`);
  const isPartial = cases.length < all.length;
  if (isPartial && saves) throw wrong("--save-baseline needs all the cases: remove --tag and --case");

  print(`${agent}: ${cases.length} cases with "${provider}"\n`);
  const report = await runSuite(target, cases, {
    provider,
    createModel: () => model.create(key),
    maxCostUsd: limit,
    stopwatch,
    ...(model.key === undefined ? { obedient } : {}),
    ...(judge ? { judge: () => model.create(key) } : {}),
    onCase: (one) => print(describeCase(one)),
  });

  const page = resolve(root, html ?? join(".data/evals", `${agent}-${provider}.html`));
  mkdirSync(dirname(page), { recursive: true });
  writeFileSync(page, toHtml(report));

  const file = join(folder, "baseline.json");
  const before = existsSync(file) ? readBaseline(readFileSync(file, "utf8"), relative(root, file)) : {};
  const results = report.cases.map(({ one, passed }) => ({ caseId: one.id, passed }));
  // What had no money to run is not missing: it is said apart, and it is not a success either.
  const comparison = compare(results, before[provider] ?? {}, { isPartial: isPartial || report.notRun.length > 0 });
  if (saves && report.notRun.length === 0) writeFileSync(file, writeBaseline(before, provider, results));
  print(describeSuite(report, saves ? undefined : comparison));
  if (saves && report.notRun.length === 0) print(`Saved in ${relative(root, file)}`);
  print(`Report: ${relative(root, page)}`);
  return report.notRun.length > 0 || (!saves && isWorse(comparison)) ? 1 : 0;
}
