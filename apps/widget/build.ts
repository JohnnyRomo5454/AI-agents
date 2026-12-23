/** Makes the one file that a site loads, and fails when it grows too much. `npm run build:widget`. */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

/** Compressed, as a browser receives it. */
export const MAX_BYTES = 40 * 1024;

export async function buildWidget(): Promise<{ script: string; bytes: number }> {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("src/main.tsx", import.meta.url))],
    bundle: true,
    minify: true,
    write: false,
    format: "iife",
    // The browsers of the last three years: the first Safari with styles that a strict CSP accepts is 16.4.
    target: ["es2022", "safari16.4"],
    jsx: "automatic",
    jsxImportSource: "preact",
    legalComments: "none",
    banner: { js: "/* AI Agents widget. (c) 2026 Johnny Romo. Includes Preact and Zod, MIT licensed. */" },
  });
  const script = outputFiles[0]?.text ?? "";
  return { script, bytes: gzipSync(script, { level: 9 }).length };
}

if (import.meta.main) {
  const { script, bytes } = await buildWidget();
  const kb = (size: number): string => `${(size / 1024).toFixed(1)} KB`;
  if (bytes > MAX_BYTES) {
    console.error(`The widget has ${kb(bytes)} compressed, and the most is ${kb(MAX_BYTES)}.`);
    process.exitCode = 1;
  } else {
    const file = fileURLToPath(new URL("dist/widget.js", import.meta.url));
    mkdirSync(fileURLToPath(new URL("dist/", import.meta.url)), { recursive: true });
    writeFileSync(file, script);
    console.log(`${file}\n${kb(bytes)} compressed, of ${kb(MAX_BYTES)}. ${kb(Buffer.byteLength(script))} without compressing.`);
  }
}
