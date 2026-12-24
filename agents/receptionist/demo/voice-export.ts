/** `npm run voice:export -- --platform retell`: what to import in the platform, for Bright Home. No accounts and no keys. */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { toAppError } from "@ai-agents/core";
import { PLATFORMS, voiceConfig } from "./voice-config.ts";

const USAGE = `npm run voice:export -- --platform ${PLATFORMS.join("|")} [--url https://your-server/voice] [--language en|es] [--out file.json]`;

async function run(): Promise<number> {
  const { values } = parseArgs({
    options: { platform: { type: "string" }, url: { type: "string" }, language: { type: "string" }, out: { type: "string" } },
  });
  const platform = PLATFORMS.find((name) => name === values.platform);
  const language = values.language ?? "en";
  if (platform === undefined || (language !== "en" && language !== "es")) {
    console.error(USAGE);
    return 2;
  }
  const config = await voiceConfig({ platform, language, webhookUrl: values.url ?? `https://agents.example.test/voice/${platform}` });
  const text = `${JSON.stringify(config, null, 2)}\n`;
  const out = values.out ?? `.data/voice/${platform}-${language}.json`;
  const file = resolve(import.meta.dirname, "../../..", out);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
  console.log(`Written to ${file}`);
  console.log("Replace every REPLACE_WITH_ value before importing it, and give --url the address of your own server.");
  return 0;
}

process.exitCode = await run().catch((error: unknown) => {
  console.error(toAppError(error).message);
  console.error(USAGE);
  return 2;
});
