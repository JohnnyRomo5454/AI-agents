/** `businesses/<id>/`: the file of each business, its keys, and what was created for it in the platform. */
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { AppError } from "@ai-agents/contracts";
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
}

const textOf = async (path: string): Promise<string | undefined> => (existsSync(path) ? readFile(path, "utf8") : undefined);

async function keysIn(path: string, shared: Readonly<Record<string, string | undefined>>): Promise<Keys> {
  const own = parseEnv((await textOf(join(path, KEYS_FILE))) ?? "");
  const google = await textOf(join(path, GOOGLE_FILE));
  return { ...keysFrom(own, shared), ...(google === undefined ? {} : { [GOOGLE_FILE]: google }) };
}

export type FolderProblem = { id: string; problems: string[] };

/** Everything that is wrong, without stopping at the first thing. For `check`. */
export async function inspectBusiness(folder: string, id: string, shared: Readonly<Record<string, string | undefined>> = {}): Promise<{ business: BusinessFolder } | { problems: string[] }> {
  if (!isBusinessId(id)) return { problems: [`"${id}" cannot be the name of a business. Use lower case letters, digits and dashes, as "limpieza-arce"`] };
  const path = join(folder, id);
  const text = await textOf(join(path, FILE));
  if (text === undefined) return { problems: [`There is no ${join(path, FILE)}`] };
  const read = readBusinessFile(text);
  return "problems" in read ? read : { business: { id, path, file: read.business, keys: await keysIn(path, shared) } };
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
export async function readBusinesses(folder: string, shared: Readonly<Record<string, string | undefined>> = {}): Promise<BusinessFolder[]> {
  if (!existsSync(folder)) throw new AppError("invalid_input", `There is no folder ${folder}. BUSINESSES_DIR has to say where the businesses are`);
  const found: BusinessFolder[] = [];
  for (const id of await businessIds(folder)) {
    const path = join(folder, id);
    const file = mustReadBusinessFile(await readFile(join(path, FILE), "utf8"), id);
    const keys = await keysIn(path, shared);
    const missing = missingKeys(file, keys);
    if (missing.length > 0) throw new AppError("invalid_input", `${id} cannot answer yet. Missing in ${join(path, KEYS_FILE)}: ${missing.map(({ name, for: what }) => `${name} (for ${what})`).join(", ")}`);
    found.push({ id, path, file, keys });
  }
  const numbers = found.flatMap(({ file: { line } }) => line.number ?? []);
  const repeated = numbers.find((number, index) => numbers.indexOf(number) !== index);
  if (repeated !== undefined) throw new AppError("invalid_input", "Two businesses have the same line.number: only one of them would get the calls");
  return found;
}
