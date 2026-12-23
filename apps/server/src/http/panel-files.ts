/** The built panel at /panel/. Its screens are addresses inside it, so an unknown one gets the page itself. */
import type { Hono } from "hono";
import type { AppEnv } from "./routes.ts";

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  svg: "image/svg+xml",
  woff2: "font/woff2",
  json: "application/json",
};

export function servePanel(app: Hono<AppEnv>, files: ReadonlyMap<string, Uint8Array>): void {
  app.get("/panel", (context) => context.redirect("/panel/"));
  app.get("/panel/*", (context) => {
    const wanted = context.req.path.slice("/panel/".length);
    const asked = files.get(wanted);
    const body = asked ?? files.get("index.html");
    // A file of a build that is gone must not be answered with the page.
    if (body === undefined || (asked === undefined && wanted.startsWith("assets/"))) return context.notFound();
    const name = asked === undefined ? "index.html" : wanted;
    return context.body(new Uint8Array(body), 200, {
      "content-type": TYPES[name.slice(name.lastIndexOf(".") + 1)] ?? "application/octet-stream",
      // The name of a built file changes with its content.
      "cache-control": name.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-store",
      "content-security-policy": "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      "referrer-policy": "same-origin",
    });
  });
}
