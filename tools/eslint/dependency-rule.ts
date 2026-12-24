import { existsSync, globSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { Rule } from "eslint";

/**
 * Enforces the dependency rule of docs/architecture.md:
 * contracts <- core <- every other package <- agents <- apps.
 */

interface Manifest {
  name: string;
  exports?: Record<string, unknown>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

interface Workspace {
  /** "packages/core" */
  folder: string;
  level: number;
  manifest: Manifest;
}

export interface Workspaces {
  root: string;
  list: readonly Workspace[];
  /** Tools shared by every test, such as Vitest. */
  rootDependencies: ReadonlySet<string>;
}

function levelOf(folder: string): number {
  if (folder === "packages/contracts") return 0;
  if (folder === "packages/core") return 1;
  if (folder.startsWith("packages/")) return 2;
  return folder.startsWith("agents/") ? 3 : 4;
}

const readManifest = (path: string): Manifest => JSON.parse(readFileSync(path, "utf8")) as Manifest;

const toPosix = (path: string): string => path.split(sep).join("/");

export function readWorkspaces(root: string): Workspaces {
  const list = globSync("{packages,agents,apps,examples}/*/package.json", { cwd: root }).map((path) => {
    const folder = toPosix(dirname(path));
    return { folder, level: levelOf(folder), manifest: readManifest(join(root, path)) };
  });
  const { dependencies, devDependencies } = readManifest(join(root, "package.json"));
  return { root, list, rootDependencies: new Set(Object.keys({ ...dependencies, ...devDependencies })) };
}

function workspaceOf(path: string, { root, list }: Workspaces): Workspace | undefined {
  const inside = toPosix(relative(root, path));
  return list.find(({ folder }) => inside === folder || inside.startsWith(`${folder}/`));
}

/** Tests, demos and evals put real pieces together, so they may use packages of their own level. Never of a higher one. */
const isTestOrDemo = (path: string, { folder }: Workspace, root: string): boolean =>
  /(^|\/)(test|demo|evals)\/|(^|\/)demo\.ts$|\.test\.tsx?$/.test(toPosix(relative(join(root, folder), path)));

const packageName = (specifier: string): string => specifier.split("/", specifier.startsWith("@") ? 2 : 1).join("/");

/** Why the import is not allowed, or undefined when it is. */
export function importProblem(file: string, specifier: string, workspaces: Workspaces): string | undefined {
  const { root, list, rootDependencies } = workspaces;
  const from = workspaceOf(file, workspaces);

  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    const target = workspaceOf(resolve(dirname(file), specifier), workspaces);
    if (target === undefined || target === from) return undefined;
    return `"${specifier}" reaches inside ${target.folder}. Import ${target.manifest.name} instead.`;
  }

  const name = packageName(specifier);
  const target = list.find(({ manifest }) => manifest.name === name);
  if (target !== undefined) {
    const entry = `.${specifier.slice(name.length)}`;
    if (!Object.hasOwn(target.manifest.exports ?? {}, entry)) {
      return `"${specifier}" is internal. Import only what the "exports" of ${name} publish.`;
    }
  }
  // Scripts and tools of the repository are not part of the product: they have no level.
  if (from === undefined || target === from) return undefined;

  const relaxed = isTestOrDemo(file, from, root);
  if (target !== undefined) {
    if (target.level > from.level) return `${from.folder} is below ${target.folder} and cannot import it.`;
    if (target.level === from.level && !relaxed) {
      return `${from.folder} and ${target.folder} are of the same level: they talk only through a contract.`;
    }
  }

  if (from.level === 0 && name !== "zod" && !relaxed) return `${from.folder} depends on nothing but Zod.`;
  if (isBuiltin(specifier)) return undefined;

  const { dependencies, peerDependencies, devDependencies } = from.manifest;
  const declared = { ...dependencies, ...peerDependencies, ...(relaxed ? devDependencies : {}) };
  if (Object.hasOwn(declared, name) || (relaxed && rootDependencies.has(name))) return undefined;
  return `${name} is not a dependency in ${from.folder}/package.json.`;
}

function findRoot(start: string): string {
  for (let folder = start; ; folder = dirname(folder)) {
    if (existsSync(join(folder, "tsconfig.base.json"))) return folder;
    if (folder === dirname(folder)) throw new Error(`No repository root above ${start}`);
  }
}

export const dependencyRule: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: { description: "Enforce the dependency rule of docs/architecture.md" },
    schema: [],
    messages: { forbidden: "{{problem}} See docs/architecture.md, dependency rule." },
  },
  create(context) {
    const workspaces = readWorkspaces(findRoot(import.meta.dirname));
    const check = (source: unknown): void => {
      // The type nodes of typescript-eslint are not part of the types of ESLint.
      const node = source as { value?: unknown; literal?: unknown } | null | undefined;
      if (node?.literal !== undefined) return check(node.literal);
      if (typeof node?.value !== "string") return;
      const problem = importProblem(context.filename, node.value, workspaces);
      if (problem !== undefined) context.report({ node: node as Rule.Node, messageId: "forbidden", data: { problem } });
    };
    /** `import(name)` could load anything, and nobody would notice. */
    const checkDynamic = (source: { type: string; expressions?: unknown[]; quasis?: { value: { cooked?: string | null } }[] }): void => {
      if (source.type === "Literal") return check(source);
      const [text] = source.quasis ?? [];
      const fixed = source.expressions?.length === 0 ? text?.value.cooked : undefined;
      // The scripts of the repository join what the packages cannot: the evals of an agent are found by its name.
      if (typeof fixed !== "string" && workspaceOf(context.filename, workspaces) === undefined) return;
      const problem =
        typeof fixed === "string" ? importProblem(context.filename, fixed, workspaces) : "The name of a dynamic import must be a fixed text.";
      if (problem !== undefined) context.report({ node: source, messageId: "forbidden", data: { problem } });
    };
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => checkDynamic(node.source as Parameters<typeof checkDynamic>[0]),
      TSImportType: (node: { source?: unknown; argument?: unknown }) => check(node.source ?? node.argument),
    };
  },
};
