/** The one file that a site loads. It is the same for all the businesses: each site says its key in its own page. */
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { Hono } from "hono";
import type { AppEnv } from "./routes.ts";

export function serveWidget(app: Hono<AppEnv>, script: string): void {
  const plain = new TextEncoder().encode(script);
  const small = new Uint8Array(gzipSync(plain, { level: 9 }));
  const etag = `"${createHash("sha256").update(plain).digest("base64url").slice(0, 22)}"`;

  app.get("/widget.js", (context) => {
    context.header("content-type", "text/javascript; charset=utf-8");
    // Short, because its address never changes and a fix must reach every site the same day.
    context.header("cache-control", "public, max-age=600");
    context.header("etag", etag);
    context.header("vary", "accept-encoding");
    // A site with `crossorigin` or with cross-origin isolation can also load it.
    context.header("access-control-allow-origin", "*");
    context.header("cross-origin-resource-policy", "cross-origin");
    if (context.req.header("if-none-match")?.includes(etag) === true) return context.body(null, 304);
    if (!/\bgzip\b/.test(context.req.header("accept-encoding") ?? "")) return context.body(plain);
    context.header("content-encoding", "gzip");
    return context.body(small);
  });
}
