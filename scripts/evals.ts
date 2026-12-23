import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runEvals } from "@ai-agents/evals";
import { MockModel } from "@ai-agents/models";

process.exitCode = await runEvals(process.argv.slice(2), {
  root: resolve(fileURLToPath(import.meta.url), "../.."),
  // The second one is the example of the engine itself, until each agent has its own.
  folders: ["agents/*/evals", "packages/evals/demo/*"],
  obedient: (fall) => MockModel.obedient(fall),
  load: (url) => import(url),
});
