/** Builds the page and serves it: npm run demo:site. */
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { buildSite } from "./build.ts";

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain" };

/** Only for this computer. It compresses text, as GitHub Pages does, so that measures are alike. */
export function serveFolder(folder: string, port: number): Promise<Server> {
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname));
    const file = join(folder, path.endsWith("/") ? `${path}index.html` : path);
    readFile(file).then(
      (content) => {
        const type = TYPES[extname(file)] ?? "application/octet-stream";
        const text = /^text|javascript/.test(type) && String(request.headers["accept-encoding"]).includes("gzip");
        response.writeHead(200, { "content-type": type, "cache-control": "max-age=600", ...(text ? { "content-encoding": "gzip" } : {}) });
        response.end(text ? gzipSync(content) : content);
      },
      () => {
        response.writeHead(404, { "content-type": "text/plain" });
        response.end("Not found");
      },
    );
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

if (import.meta.main) {
  const folder = fileURLToPath(new URL("dist", import.meta.url));
  await buildSite(folder);
  const port = Number(process.env.PORT ?? 3004);
  await serveFolder(folder, port);
  process.stdout.write(`The page: http://localhost:${port}/  and in Spanish: http://localhost:${port}/es/\n`);
}
