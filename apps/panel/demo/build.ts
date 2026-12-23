/** Builds the panel and reads the result, so a server can serve it at /panel/. */
import { join } from "node:path";
import { readPanel } from "@ai-agents/server";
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
  const files = await readPanel(outDir);
  if (files === undefined) throw new Error("The build left no page");
  return files;
}

if (import.meta.main) await buildPanel();
