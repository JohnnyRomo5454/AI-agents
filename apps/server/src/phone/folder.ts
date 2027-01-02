/**
 * The folder of the businesses:
 *
 *   .env                     keys that all of them share, such as one bot of Telegram
 *   <id>/business.json       what makes its phone
 *   <id>/.env                its own keys, which count before the shared ones
 *   <id>/google.json         the service account of Google, when it uses a calendar or a sheet
 *   <id>/platform.json       what was created for it in the platform
 */
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { AppError } from "@ai-agents/contracts";
import { z } from "zod";
import { mustReadBusinessFile, readBusinessFile, type BusinessFile } from "./business-file.ts";
import { GOOGLE_FILE, keysFrom, missingKeys, type Keys } from "./keys.ts";

export const FILE = "business.json";
export const KEYS_FILE = ".env";
/** What `create` made in the platform. Not a key, and not to be written by hand. */
export const MADE_FILE = "platform.json";

/** Lower case letters, digits and dashes: it goes in the address that the platform calls. */
export const isBusinessId = (id: string): boolean => /^[a-z0-9][a-z0-9-]{1,62}$/.test(id);

export interface BusinessFolder {
  id: string;
  path: string;
  file: BusinessFile;
  keys: Keys;
  /** Its assistant in the platform, once `create` made it. */
  agentId?: string;
}

const textOf = async (path: string): Promise<string | undefined> => (existsSync(path) ? readFile(path, "utf8") : undefined);

async function keysOf(folder: string, id: string): Promise<Keys> {
  const read = async (path: string) => parseEnv((await textOf(path)) ?? "");
  const google = (await textOf(join(folder, id, GOOGLE_FILE))) ?? (await textOf(join(folder, GOOGLE_FILE)));
  return { ...keysFrom(await read(join(folder, id, KEYS_FILE)), await read(join(folder, KEYS_FILE))), ...(google === undefined ? {} : { [GOOGLE_FILE]: google }) };
}

const madeSchema = z.object({ agentId: z.string().min(1) });
/** Only the calls by WhatsApp need it, so what is missing or broken stops nothing. */
async function agentOf(path: string): Promise<{ agentId?: string }> {
  try {
    return { agentId: madeSchema.parse(JSON.parse((await textOf(join(path, MADE_FILE))) ?? "{}")).agentId };
  } catch {
    return {};
  }
}

/** Everything that is wrong, without stopping at the first thing. For `check`. */
export async function inspectBusiness(folder: string, id: string): Promise<{ business: BusinessFolder } | { problems: string[] }> {
  if (!isBusinessId(id)) return { problems: [`"${id}" cannot be the name of a business. Use lower case letters, digits and dashes, as "limpieza-arce"`] };
  const path = join(folder, id);
  const text = await textOf(join(path, FILE));
  if (text === undefined) return { problems: [`There is no ${join(path, FILE)}`] };
  const read = readBusinessFile(text);
  return "problems" in read ? read : { business: { id, path, file: read.business, keys: await keysOf(folder, id) } };
}

export async function businessIds(folder: string): Promise<string[]> {
  if (!existsSync(folder)) return [];
  const entries = await readdir(folder, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory() && isBusinessId(entry.name) && existsSync(join(folder, entry.name, FILE))).map(({ name }) => name).sort();
}

/**
 * For the server. One business that is wrong stops the start: with it left out, its phone would ring and nobody would
 * know why.
 */
export async function readBusinesses(folder: string): Promise<BusinessFolder[]> {
  if (!existsSync(folder)) throw new AppError("invalid_input", `There is no folder ${folder}. BUSINESSES_DIR has to say where the businesses are`);
  const found: BusinessFolder[] = [];
  for (const id of await businessIds(folder)) {
    const path = join(folder, id);
    const file = mustReadBusinessFile(await readFile(join(path, FILE), "utf8"), id);
    const keys = await keysOf(folder, id);
    const missing = missingKeys(file, keys);
    if (missing.length > 0) throw new AppError("invalid_input", `${id} cannot answer yet. Missing in ${join(path, KEYS_FILE)}: ${missing.map(({ name, for: what }) => `${name} (for ${what})`).join(", ")}`);
    found.push({ id, path, file, keys, ...(await agentOf(path)) });
  }
  const numbers = found.flatMap(({ file: { line } }) => line.number ?? []);
  const repeated = numbers.find((number, index) => numbers.indexOf(number) !== index);
  if (repeated !== undefined) throw new AppError("invalid_input", "Two businesses have the same line.number: only one of them would get the calls");
  return found;
}
