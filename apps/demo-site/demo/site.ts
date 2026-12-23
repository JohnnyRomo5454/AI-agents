/** Serves the website of Bright Home. Another address than the chat, as in real life. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { page, type Chat } from "./page.ts";

const FILES: Record<string, { type: string; path: string }> = {
  "styles.css": { type: "text/css; charset=utf-8", path: new URL("../public/styles.css", import.meta.url).pathname },
  "site.js": { type: "text/javascript; charset=utf-8", path: new URL("../public/site.js", import.meta.url).pathname },
  "logo.svg": { type: "image/svg+xml", path: new URL("../public/logo.svg", import.meta.url).pathname },
  "figtree.woff2": { type: "font/woff2", path: createRequire(import.meta.url).resolve("@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2") },
};

export interface Site {
  url: string;
  /** The page needs the key of the chat, and the chat needs to know the address of the page. */
  connect: (chat: Chat) => void;
  stop: () => Promise<void>;
}

export async function openSite(port: number): Promise<Site> {
  let chat: Chat | undefined;
  const app = new Hono();
  app.use("*", async (context, next) => {
    await next();
    // As strict as a bank would have it. The chat needs the three lines with its address, and nothing `unsafe`.
    const server = chat?.server ?? "";
    context.header(
      "content-security-policy",
      ["default-src 'none'", `script-src 'self' ${server}`, `connect-src ${server}`, "style-src 'self'", "font-src 'self'", "img-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join("; "),
    );
    context.header("x-content-type-options", "nosniff");
    context.header("cache-control", "no-cache");
  });
  app.get("/", (context) => (chat === undefined ? context.text("Starting", 503) : context.html(page("en", chat))));
  app.get("/es/", (context) => (chat === undefined ? context.text("Starting", 503) : context.html(page("es", chat))));
  for (const [name, { type, path }] of Object.entries(FILES)) {
    const content = new Uint8Array(readFileSync(path));
    app.get(`/${name}`, (context) => context.body(content, 200, { "content-type": type }));
  }

  let close: () => Promise<void> = async () => undefined;
  const used = await new Promise<number>((resolve, reject) => {
    const server = serve({ fetch: app.fetch, port }, (info) => resolve(info.port));
    server.once("error", reject);
    close = () => new Promise((done) => server.close(() => done()));
  });
  return { url: `http://localhost:${used}`, connect: (found) => void (chat = found), stop: () => close() };
}
