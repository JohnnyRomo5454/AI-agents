/** `new`: the folder of a business, from one of the examples. */
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { mustReadBusinessFile } from "../business-file.ts";
import { FILE, isBusinessId, KEYS_FILE } from "../folder.ts";
import { GOOGLE_FILE, neededKeys } from "../keys.ts";
import type { Context } from "./context.ts";
import { whereIs } from "./help.ts";

const EXAMPLES = join(import.meta.dirname, "../../../../../examples/phones/businesses");
/** The least that a phone needs. */
const SMALLEST = "pinturas-olmo";

/** Its folder, with an example and the place of each key. */
export async function copyExample(context: Context, id: string, like = SMALLEST): Promise<void> {
  const { folder, say } = context;
  const path = join(folder, id);
  const text = await readFile(join(EXAMPLES, like, FILE), "utf8");
  const needed = neededKeys(mustReadBusinessFile(text, like));
  await mkdir(path, { recursive: true, mode: 0o700 });
  await writeFile(join(path, FILE), text);
  const keys = needed.filter(({ name }) => name !== GOOGLE_FILE);
  const head = say(`# Las llaves de ${id}. Las que dejes vacías se toman de ${join(folder, KEYS_FILE)}, si están ahí.`, `# The keys of ${id}. The ones that you leave empty are taken from ${join(folder, KEYS_FILE)}, if they are there.`);
  await writeFile(join(path, KEYS_FILE), `${[head, ...keys.flatMap(({ name }) => [`# ${whereIs(name, context)}`, `${name}=`])].join("\n")}\n`, { mode: 0o600 });
}

export async function newBusiness(context: Context, id: string, like = SMALLEST): Promise<number> {
  const { folder, print, say } = context;
  if (!isBusinessId(id)) {
    print(say(`"${id}" no puede ser el nombre de la carpeta. Usa letras minúsculas, números y guiones, como "limpieza-arce".`, `"${id}" cannot be the name of the folder. Use lower case letters, digits and dashes, as "limpieza-arce".`));
    return 2;
  }
  const examples = existsSync(EXAMPLES) ? (await readdir(EXAMPLES)).sort() : [];
  if (!examples.includes(like)) {
    print(say(`No hay un ejemplo "${like}". Hay: ${examples.join(", ")}.`, `There is no example "${like}". There are: ${examples.join(", ")}.`));
    return 2;
  }
  const path = join(folder, id);
  if (existsSync(path)) {
    print(say(`Ya existe ${path}. No cambié nada.`, `${path} already exists. Nothing was changed.`));
    return 1;
  }
  await copyExample(context, id, like);
  print(say(`Listo: ${path}`, `Done: ${path}`));
  print(say(`\n1. Abre ${FILE} y cambia todo: es de una empresa inventada.\n2. Escribe las llaves en ${KEYS_FILE}.\n3. npm run phone -- check ${id} --es`, `\n1. Open ${FILE} and change everything: it is of an invented company.\n2. Write the keys in ${KEYS_FILE}.\n3. npm run phone -- check ${id}`));
  return 0;
}
