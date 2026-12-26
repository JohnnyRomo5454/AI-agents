import { AppError } from "@ai-agents/contracts";
import { toAppError } from "@ai-agents/core";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { routePath } from "hono/route";
import type { Runtime } from "../runtime.ts";
import { authorize } from "./auth.ts";
import { connectionRoutes } from "./connections.ts";
import { serveMcp } from "./mcp.ts";
import { agentRoutes } from "./agents.ts";
import { documentRoutes } from "./documents.ts";
import { healthRoutes } from "./health.ts";
import { servePanel } from "./panel-files.ts";
import { panelRoutes } from "./panel.ts";
import { phoneRoutes } from "./phone.ts";
import { settingsRoutes } from "./settings.ts";
import { Routes, STATUS, type AppEnv } from "./routes.ts";
import { teamRoutes } from "./team.ts";
import { webhookRoutes } from "./webhooks.ts";
import { widgetRoutes } from "./widget.ts";
import { serveWidget } from "./widget-file.ts";

const MAX_BODY = 64 * 1024;
/** A provider can put many messages in one delivery. */
const MAX_WEBHOOK_BODY = 512 * 1024;
/** Every request of a call brings all that was said in it. */
const MAX_CALL_BODY = 4 * 1024 * 1024;
/** A file of 15 MB, written as base64 inside JSON. */
const MAX_UPLOAD_BODY = 21 * 1024 * 1024;

/** What a visitor reads when something fails: never the technical reason. */
const PUBLIC_MESSAGES: Partial<Record<string, string>> = {
  unauthorized: "Your session is not valid. Reload the page.",
  forbidden: "This is not allowed from here.",
  rate_limited: "Too many messages. Wait a minute and try again.",
  invalid_input: "The message could not be read.",
};

/** Doors that anybody can knock on. */
const PUBLIC_PATHS = ["/v1/widget/", "/v1/webhooks/", "/v1/voice/", "/v1/texts/"];

export interface AppOptions {
  version?: string;
  /** Ends the open streams when the server stops. */
  closing?: AbortSignal;
  /** The built widget, to give it at /widget.js. */
  widget?: string;
  /** For the tests: every answer must be what its route says. */
  checkAnswers?: boolean;
  /** The built panel, by path inside it, to give it at /panel/. */
  panel?: ReadonlyMap<string, Uint8Array>;
}

export function createApp(runtime: Runtime, { version = "1", closing = new AbortController().signal, widget, checkAnswers, panel }: AppOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const tooLarge = (maxSize: number) =>
    bodyLimit({ maxSize, onError: (context) => context.json({ error: { code: "invalid_input", message: "The request is too large" } }, 413) });

  app.use("*", async (context, next) => {
    const from = runtime.clock.now().getTime();
    await next();
    // The route as it was declared, never the address: that has ids.
    runtime.measure.request(context.req.method, routePath(context as Context, -1), context.res.status, runtime.clock.now().getTime() - from);
    context.header("x-content-type-options", "nosniff");
    if (!context.res.headers.has("cache-control")) context.header("cache-control", "no-store");
  });
  // A browser hides an answer without this header, and the widget must tell "your session ended" from "there is no
  // server". It gives nothing away: there are no cookies here, and what a site can do is checked in each request.
  app.use("/v1/widget/*", async (context, next) => {
    await next();
    const origin = context.req.header("origin");
    if (context.res.status < 400 || origin === undefined) return;
    context.header("access-control-allow-origin", origin);
    context.header("vary", "origin");
  });
  app.use("/v1/webhooks/*", tooLarge(MAX_WEBHOOK_BODY));
  app.use("/v1/voice/*", tooLarge(MAX_CALL_BODY));
  app.use("/v1/texts/*", tooLarge(MAX_BODY));
  app.use("/v1/widget/*", tooLarge(MAX_BODY));
  // Before reading a file of the knowledge, who sends it.
  const small = tooLarge(MAX_BODY);
  const big = tooLarge(MAX_UPLOAD_BODY);
  app.use(
    "/v1/panel/*",
    createMiddleware<AppEnv>(async (context, next) => {
      if (context.req.path !== "/v1/panel/knowledge" || context.req.method !== "POST") return small(context, next);
      await authorize(runtime, context, "admin");
      return big(context, next);
    }),
  );
  app.use("/v1/conversations/*", tooLarge(MAX_BODY));
  app.use("/mcp", tooLarge(MAX_BODY));
  const { documents } = runtime;
  if (documents !== undefined) {
    const upload = tooLarge(MAX_UPLOAD_BODY);
    const other = tooLarge(MAX_BODY);
    const limits = createMiddleware<AppEnv>(async (context, next) => {
      if (context.req.path !== "/v1/documents" || context.req.method !== "POST") return other(context, next);
      // Who it is comes before reading megabytes of what it sends.
      await authorize(runtime, context, "write");
      return upload(context, next);
    });
    app.use("/v1/documents/*", limits);
  }

  // The browser asks before sending. Who may really do what is checked in each request.
  app.options("/v1/widget/*", (context) => {
    context.header("access-control-allow-origin", context.req.header("origin") ?? "");
    context.header("access-control-allow-methods", "GET, POST");
    context.header("access-control-allow-headers", "authorization, content-type, last-event-id");
    context.header("access-control-max-age", "600");
    context.header("vary", "origin");
    return context.body(null, 204);
  });

  const routes = new Routes(app, checkAnswers);
  healthRoutes(routes, runtime.storage);
  if (widget !== undefined) serveWidget(app, widget);
  widgetRoutes(routes, runtime, closing);
  webhookRoutes(routes, runtime);
  if (runtime.phones !== undefined) phoneRoutes(routes, runtime, runtime.phones);
  teamRoutes(routes, runtime);
  panelRoutes(routes, runtime);
  agentRoutes(routes, runtime);
  settingsRoutes(routes, runtime);
  connectionRoutes(routes, runtime);
  serveMcp(app, runtime);
  if (panel !== undefined) servePanel(app, panel);
  if (documents !== undefined) documentRoutes(routes, runtime, documents);
  routes.add({ method: "get", path: "/v1/openapi.json", summary: "This description", door: "public" }, async () => routes.openApi(version));

  app.notFound((context) => context.json({ error: { code: "not_found", message: "There is nothing here" } }, 404));
  app.onError((cause, context) => {
    const error = cause instanceof AppError ? cause : toAppError(cause);
    const status = STATUS[error.code];
    if (status >= 500) runtime.logger.error("Request failed", { path: context.req.routePath, error });
    const isPublic = PUBLIC_PATHS.some((path) => context.req.path.startsWith(path));
    const message = isPublic || status >= 500 ? (PUBLIC_MESSAGES[error.code] ?? "Something went wrong. Try again later.") : error.message;
    if (status === 429) context.header("retry-after", "60");
    return context.json({ error: { code: error.code, message } }, status);
  });
  return app;
}
