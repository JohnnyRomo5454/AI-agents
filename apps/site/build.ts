/** Writes the page into `dist`: two HTML files, the style, the letters, the screenshots and the script of the chat. */
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import type { Language } from "@ai-agents/contracts";
import { build, type Plugin } from "esbuild";
import { openAgent } from "./src/agent.ts";
import { collectData } from "./src/collect.ts";
import { CONTENT } from "./src/content.ts";
import { memorySearch, type SearchData } from "./src/memory-search.ts";
import { renderPage, type ImageSize, type SampleLine } from "./src/page.ts";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** What the packages ask of Node, which a browser does not have. */
const forTheBrowser: Plugin = {
  name: "for-the-browser",
  setup(bundle) {
    bundle.onResolve({ filter: /^node:/ }, ({ path }) => ({ path, namespace: "node" }));
    const replaced: Record<string, string> = {
      "node:crypto": `module.exports = { createHash: require(${JSON.stringify(here("src/browser/hash.ts"))}).createHash };`,
      // Where the program that reads documents is. The page reads none.
      "node:url": 'module.exports = { fileURLToPath: () => "" };',
    };
    bundle.onLoad({ filter: /.*/, namespace: "node" }, ({ path }) => ({ contents: replaced[path] ?? "module.exports = {};", resolveDir: here(".") }));
    // Zod brings its messages in fifty languages, and nobody reads them here.
    bundle.onLoad({ filter: /zod[\\/]v4[\\/]locales[\\/]index\.js$/ }, () => ({ contents: 'export { default as en } from "./en.js";', resolveDir: here("../../node_modules/zod/v4/locales") }));
    // The documents of the scenario are read from disk in Node. The page gets them already cut, in SEARCH_DATA.
    bundle.onResolve({ filter: /^@ai-agents\/knowledge\/testing$/ }, ({ path }) => ({ path, namespace: "scenario" }));
    bundle.onLoad({ filter: /.*/, namespace: "scenario" }, () => ({ contents: "export const loadScenario = () => ({ documents: [], tunings: {}, contentOf: () => new Uint8Array() });" }));
  },
};

export async function bundleChat(data: SearchData): Promise<string> {
  const { outputFiles } = await build({
    entryPoints: [here("src/chat.ts")],
    bundle: true,
    minify: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: ["es2022", "safari16.4"],
    legalComments: "none",
    logLevel: "silent",
    define: { SEARCH_DATA: JSON.stringify(data), "process.env": "{}" },
    inject: [here("src/browser/buffer.ts")],
    plugins: [forTheBrowser],
    banner: { js: "/* (c) 2026 Johnny Romo. Includes Zod, MIT licensed. */" },
  });
  return outputFiles[0]?.text ?? "";
}

/** The conversation shown before the script runs, and without it: the agent really answers it, here. */
export async function sampleOf(data: SearchData, language: Language): Promise<SampleLine[]> {
  const agent = await openAgent(await memorySearch(data), language);
  const lines: SampleLine[] = [{ from: "agent", text: agent.greeting, sources: [] }];
  const [first = "", second = "", third = ""] = CONTENT[language].chat.suggestions;
  for (const message of [first, second, third]) {
    lines.push({ from: "customer", text: message, sources: [] });
    const { text, citations } = await agent.say(message);
    lines.push({ from: "agent", text, sources: citations.map(({ title, locator }) => [title, locator].filter(Boolean).join(", ")) });
  }
  return lines;
}

const sizeOfPng = (file: Buffer): ImageSize => ({ width: file.readUInt32BE(16), height: file.readUInt32BE(20) });

export async function buildSite(out: string): Promise<{ scriptBytes: number }> {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "es"), { recursive: true });
  mkdirSync(join(out, "assets"), { recursive: true });

  const images: Record<string, ImageSize> = {};
  for (const { image } of CONTENT.en.agents.list) {
    const source = here(`../../docs/images/${image.file}`);
    images[image.file] = sizeOfPng(readFileSync(source));
    copyFileSync(source, join(out, "assets", image.file));
  }
  for (const file of ["bricolage-grotesque.woff2", "hanken-grotesk.woff2", "LICENSE.txt"]) copyFileSync(here(`public/assets/${file}`), join(out, "assets", file));
  copyFileSync(here("src/style.css"), join(out, "assets", "style.css"));

  const data = await collectData();
  const script = await bundleChat(data);
  writeFileSync(join(out, "assets", "chat.js"), script);
  writeFileSync(join(out, "index.html"), renderPage("en", await sampleOf(data, "en"), images));
  writeFileSync(join(out, "es", "index.html"), renderPage("es", await sampleOf(data, "es"), images));
  return { scriptBytes: gzipSync(script, { level: 9 }).length };
}

if (import.meta.main) {
  const { scriptBytes } = await buildSite(here("dist"));
  process.stdout.write(`apps/site/dist is ready. The script of the chat: ${(scriptBytes / 1024).toFixed(0)} KB compressed.\n`);
}
