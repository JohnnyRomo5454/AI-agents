/** `npm run phone -- <command>`: everything that is done by hand with the phone of a business. In Spanish with `--es`. */
import { createInterface } from "node:readline/promises";
import { systemClock, toAppError } from "@ai-agents/core";
import { run } from "./run.ts";

const lines = createInterface({ input: process.stdin, output: process.stdout });
const closed = new Promise<undefined>((resolve) => lines.once("close", () => resolve(undefined)));
let isClosed = false;
void closed.then(() => {
  isClosed = true;
});
// Ctrl+D closes it, and then a question is never answered.
const ask = async (prompt: string): Promise<string | undefined> => (isClosed ? undefined : Promise.race([lines.question(prompt), closed]));

process.exitCode = await run(process.argv.slice(2), { print: (line = "") => console.log(line), env: process.env, now: () => systemClock.now(), ask }).catch((error: unknown) => {
  console.error(toAppError(error).message);
  return 1;
});
lines.close();
