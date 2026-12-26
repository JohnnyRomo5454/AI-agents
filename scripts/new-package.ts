import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

function filesFor(name: string): Record<string, string> {
  return {
    "package.json": json({
      name: `@ai-agents/${name}`,
      version: "0.1.0",
      private: true,
      description: "",
      license: "UNLICENSED",
      type: "module",
      exports: { ".": "./src/index.ts" },
      dependencies: { "@ai-agents/contracts": "*", "@ai-agents/core": "*" },
    }),
    "src/index.ts": "/** Public entry: other packages can import only what is exported here. */\nexport {};\n",
    "test/index.test.ts": `import { expect, it } from "vitest";

it("can be imported by its public name", async () => {
  await expect(import("@ai-agents/${name}")).resolves.toBeDefined();
});
`,
  };
}

/** Creates packages/<name> and returns the files written. Never touches a folder that exists. */
export function createPackage(root: string, name: string): string[] {
  if (!NAME.test(name)) throw new Error(`"${name}" is not a valid name. Use lowercase words joined by hyphens: agent-engine`);
  const folder = posix.join("packages", name);
  if (existsSync(join(root, folder))) throw new Error(`${folder} already exists`);

  return Object.entries(filesFor(name)).map(([file, content]) => {
    const path = posix.join(folder, file);
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
    return path;
  });
}

function main(): void {
  const [name = "", ...rest] = process.argv.slice(2);
  if (name === "" || rest.length > 0) {
    console.error("Usage: npm run new:package <name>");
    process.exitCode = 1;
    return;
  }
  try {
    const files = createPackage(resolve(import.meta.dirname, ".."), name);
    console.log(`Created:\n${files.map((file) => `  ${file}`).join("\n")}\n\nNow run "npm install" to link it.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
