/**
 * Every link to this repository and every command of the documents must exist: npm run check:docs.
 * Outside links are not opened: a check that needs the network fails for reasons of others.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** How this repository is written in a full address. */
const ITSELF = /^https:\/\/github\.com\/JohnnyRomo5454\/AI-agents\/(?:blob|tree)\/main\/([^#?]*)(#.*)?$/i;
const IGNORED = new Set(["node_modules", "dist", ".git", ".data", "coverage", "vendor"]);
/** What a command may name before it exists: it is written by the reader or made by a build. */
const MADE_LATER = /^(?:my-|your-)|\/dist\/|^\.data\//;

export function documentsOf(root: string, folder = root): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return IGNORED.has(entry.name) || path === join(root, "scenarios") ? [] : documentsOf(root, path);
    return entry.name.endsWith(".md") ? [path] : [];
  });
}

/** Without the blocks of code, the ones inside a list included. */
const withoutBlocks = (markdown: string): string => markdown.replace(/^[ \t]*```[\s\S]*?^[ \t]*```/gm, "");

/** The addresses that GitHub gives to the titles of a document. */
export function anchorsOf(markdown: string): Set<string> {
  const seen = new Map<string, number>();
  const anchors = new Set<string>();
  for (const [, title = ""] of withoutBlocks(markdown).matchAll(/^#{1,6}\s+(.+?)\s*$/gm)) {
    const slug = title
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_ -]/gu, "")
      .replace(/ /g, "-");
    const times = seen.get(slug) ?? 0;
    seen.set(slug, times + 1);
    anchors.add(times === 0 ? slug : `${slug}-${times}`);
  }
  return anchors;
}

function linkProblems(root: string, file: string, markdown: string): string[] {
  const prose = withoutBlocks(markdown).replace(/`[^`\n]*`/g, "code");
  const targets = [...prose.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g), ...prose.matchAll(/(?:href|src)="([^"]+)"/g), ...prose.matchAll(/^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)/gm)].map(([, target = ""]) => target);
  return targets.flatMap((target) => {
    const own = ITSELF.exec(target);
    if (own === null && /^(?:[a-z]+:|\[)/i.test(target)) return [];
    const [path = "", anchor] = own === null ? target.split("#") : [own[1] ?? "", own[2]?.slice(1)];
    if (/%(?![\da-f]{2})/i.test(path)) return [`link to ${target}: a % that is not of an address`];
    const to = path === "" ? file : resolve(own === null ? dirname(file) : root, decodeURIComponent(path));
    if (!existsSync(to)) return [`link to ${target}: there is no such file`];
    if (anchor === undefined || !to.endsWith(".md") || statSync(to).isDirectory()) return [];
    return anchorsOf(readFileSync(to, "utf8")).has(anchor.toLowerCase()) ? [] : [`link to ${target}: there is no such title`];
  });
}

interface Scripts {
  root: Set<string>;
  workspaces: Map<string, Set<string>>;
}

function scriptsOf(root: string): Scripts {
  const read = (folder: string): { name: string; scripts?: Record<string, string> } => JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as { name: string; scripts?: Record<string, string> };
  const workspaces = new Map(
    ["packages", "agents", "apps", "examples"].flatMap((group) => {
      const folder = join(root, group);
      if (!existsSync(folder)) return [];
      return readdirSync(folder)
        .map((name) => join(folder, name))
        .filter((path) => existsSync(join(path, "package.json")))
        .map((path) => {
          const { name, scripts = {} } = read(path);
          return [name, new Set(Object.keys(scripts))] as const;
        });
    }),
  );
  return { root: new Set(Object.keys(read(root).scripts ?? {})), workspaces };
}

/** The commands of the blocks of code, and the ones written inside a sentence. */
function commandsOf(markdown: string): string[] {
  const blocks = [...markdown.matchAll(/^[ \t]*```(?:bash|sh|shell|console)?\r?\n([\s\S]*?)^[ \t]*```/gm)].flatMap(([, block = ""]) => block.replace(/\\\n/g, " ").split("\n"));
  const inline = [...withoutBlocks(markdown).matchAll(/`((?:npm|node) [^`\n]+)`/g)].map(([, command = ""]) => command);
  return [...blocks, ...inline].flatMap((line) => line.replace(/(^|\s)#.*$/, "").split(/&&|;|\|/)).map((command) => command.trim());
}

function commandProblems(root: string, file: string, markdown: string, scripts: Scripts): string[] {
  // What the document creates with its first command does not exist before it.
  const created = new Set([...markdown.matchAll(/npm run new:(?:agent|package) ([a-z0-9-]+)/g)].map(([, name = ""]) => `@ai-agents/${name}`));
  return commandsOf(markdown).flatMap((command) => {
    const words = command.replace(/ (?:--workspace=|-w[ =])/, " --workspace ").split(/\s+/).filter((word) => !/^[A-Z_]+=/.test(word));
    const [program, ...rest] = words;
    if (program === "npm" && ["run", "start", "test"].includes(rest[0] ?? "")) {
      const script = rest[0] === "run" ? (rest[1] ?? "") : (rest[0] ?? "");
      if (script.startsWith("<") || script === "" || script.startsWith("-")) return [];
      const own = rest.slice(0, rest.includes("--") ? rest.indexOf("--") : rest.length);
      const workspace = own.includes("--workspace") ? own[own.indexOf("--workspace") + 1] : undefined;
      if (workspace !== undefined && created.has(workspace)) return [];
      const known = workspace === undefined ? scripts.root : scripts.workspaces.get(workspace);
      return known?.has(script) === true ? [] : [`command "${command}": there is no script ${script}${workspace === undefined ? "" : ` in ${workspace}`}`];
    }
    if (program === "node") {
      const path = rest.find((word) => /\.(?:ts|js|mjs)$/.test(word));
      if (path === undefined || MADE_LATER.test(path) || path.startsWith("<") || path.startsWith("/")) return [];
      return existsSync(join(root, path)) || existsSync(join(dirname(file), path)) ? [] : [`command "${command}": there is no ${path}`];
    }
    return [];
  });
}

export function checkDocs(root: string): { documents: number; problems: string[] } {
  const scripts = scriptsOf(root);
  const documents = documentsOf(root);
  const problems = documents.flatMap((file) => {
    const markdown = readFileSync(file, "utf8");
    return [...linkProblems(root, file, markdown), ...commandProblems(root, file, markdown, scripts)].map((problem) => `${relative(root, file)}: ${problem}`);
  });
  return { documents: documents.length, problems };
}

if (import.meta.main) {
  const { documents, problems } = checkDocs(resolve(fileURLToPath(import.meta.url), "../.."));
  for (const problem of problems) process.stdout.write(`${problem}\n`);
  process.stdout.write(`${documents} documents, ${problems.length} broken links or commands.\n`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}
