/** `npm run new:agent <name>`: an agent that already works, to change it piece by piece. See docs/new-agent.md. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const TEMPLATE = join(import.meta.dirname, "templates/agent");

/** Every way in which the name is written: front-desk, FrontDesk, FRONT_DESK, Front desk. */
function namesOf(name: string): Record<string, string> {
  const words = name.split("-");
  const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);
  return { name, Name: words.map(capital).join(""), NAME: words.join("_").toUpperCase(), Title: capital(words.join(" ")) };
}

/** Creates agents/<name> and returns the files written. Never touches a folder that exists. */
export function createAgent(root: string, name: string): string[] {
  if (!NAME.test(name)) throw new Error(`"${name}" is not a valid name. Use lowercase words joined by hyphens: front-desk`);
  const folder = posix.join("agents", name);
  // Both are `@ai-agents/<name>`.
  for (const taken of [folder, join("packages", name), join("apps", name)]) if (existsSync(join(root, taken))) throw new Error(`${taken} already exists`);

  const names = namesOf(name);
  return readdirSync(TEMPLATE, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".txt"))
    .sort()
    .map((file) => {
      // As every document writes it, also on Windows.
      const path = posix.join(folder, file.split(sep).join("/").replace(/\.txt$/, ""));
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), readFileSync(join(TEMPLATE, file), "utf8").replace(/\{\{(\w+)\}\}/g, (whole, key: string) => names[key] ?? whole));
      return path;
    });
}

function main(): void {
  const [name = "", ...rest] = process.argv.slice(2);
  if (name === "" || rest.length > 0) {
    console.error("Usage: npm run new:agent <name>");
    process.exitCode = 1;
    return;
  }
  try {
    const files = createAgent(resolve(import.meta.dirname, ".."), name);
    console.log(`Created:\n${files.map((file) => `  ${file}`).join("\n")}

It already works:
  npm install                                    links it
  npm run demo --workspace @ai-agents/${name}
  npm run evals -- --agent ${name} --save-baseline

What to change, and in which order: docs/new-agent.md`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
