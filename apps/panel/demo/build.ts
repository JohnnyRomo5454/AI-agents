/** Builds the panel and reads the result, so a server can serve it at /panel/. */
import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import react from "@vitejs/plugin-react";
import { build } from "vite";

const root = join(import.meta.dirname, "..");
export async function buildPanel(outDir = join(root, "dist")): Promise<Map<string, Uint8Array>> {
  await build({
    root,
    configFile: false,
    base: "/panel/",
    logLevel: "warn",
    plugins: [react()],
    // The reader of PDFs is large, and it is the one thing that cannot be smaller.
    build: { outDir, emptyOutDir: true, chunkSizeWarningLimit: 900 },
  });
  const files = new Map<string, Uint8Array>();
  for (const entry of await readdir(outDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(relative(outDir, path), await readFile(path));
  }
  return files;
}

if (import.meta.main) await buildPanel();
