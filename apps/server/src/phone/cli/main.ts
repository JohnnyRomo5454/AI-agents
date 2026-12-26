/** `npm run phone -- <command>`: everything that is done by hand with the phone of a business. In Spanish with `--es`. */
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { systemClock, toAppError } from "@ai-agents/core";
import { run } from "./run.ts";
import { openTunnel } from "./tunnel.ts";

let isHidden = false;
// What is written goes through here, so that a key is not left on the screen.
const screen = new Writable({
  write: (chunk: Buffer, _, done) => {
    if (!isHidden) process.stdout.write(chunk);
    done();
  },
});
const lines = createInterface({ input: process.stdin, output: screen, terminal: process.stdin.isTTY === true && process.stdout.isTTY === true });
const closed = new Promise<undefined>((resolve) => lines.once("close", () => resolve(undefined)));
let isClosed = false;
void closed.then(() => {
  isClosed = true;
});
// Ctrl+D closes it, and then a question is never answered.
const ask = async (prompt: string): Promise<string | undefined> => (isClosed ? undefined : Promise.race([lines.question(prompt), closed]));
const askSecret = async (prompt: string): Promise<string | undefined> => {
  process.stdout.write(prompt);
  isHidden = true;
  try {
    return await ask("");
  } finally {
    isHidden = false;
    process.stdout.write("\n");
  }
};

process.exitCode = await run(process.argv.slice(2), { print: (line = "") => console.log(line), env: process.env, now: () => systemClock.now(), ask, askSecret, openTunnel: openTunnel() }).catch((error: unknown) => {
  console.error(toAppError(error).message);
  return 1;
});
lines.close();
