/** Whether a process is alive and can work. The server has these with its other routes; a worker alone, only these. */
import type { PostgresStorage } from "@ai-agents/storage";
import { Hono } from "hono";
import { Routes, type AppEnv } from "./routes.ts";

export function healthRoutes(routes: Routes, storage: PostgresStorage): void {
  routes.add({ method: "get", path: "/health", summary: "The process is alive", door: "public" }, async () => ({ ok: true }));
  routes.add({ method: "get", path: "/ready", summary: "It can work: the database answers and is up to date", door: "public" }, async (context) => {
    const ready = await storage.isReady().catch(() => false);
    return context.json({ ready }, ready ? 200 : 503);
  });
}

export function healthApp(storage: PostgresStorage): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  healthRoutes(new Routes(app), storage);
  return app;
}
