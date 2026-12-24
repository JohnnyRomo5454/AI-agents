/** The accounts that a business connects, such as its Google Calendar: how they are, and connecting them. */
import { AppError } from "@ai-agents/contracts";
import { z } from "zod";
import type { Runtime } from "../runtime.ts";
import { authorize } from "./auth.ts";
import type { Routes } from "./routes.ts";
import * as answers from "./schemas.ts";

const provider = z.string().min(1).max(40);
const startBody = z.object({ provider });
const finishBody = z.object({ state: z.string().min(1).max(500), code: z.string().min(1).max(2000), account: z.string().max(100).optional() });

export function connectionRoutes(routes: Routes, runtime: Runtime): void {
  const { connections, logger } = runtime;
  const here = (): NonNullable<Runtime["connections"]> => {
    if (connections === undefined) throw new AppError("not_found", "This server has no accounts to connect");
    return connections;
  };

  routes.add({ method: "get", path: "/v1/panel/connections", summary: "The accounts that can be connected, and how each one is", door: "staff", answer: answers.accountList }, async (context) => {
    const { tenantId } = await authorize(runtime, context, "read");
    return { connections: (await connections?.status(tenantId)) ?? [] };
  });

  routes.add({ method: "post", path: "/v1/panel/connections/start", summary: "Gives the address where the person lets us in", door: "staff", body: startBody, answer: answers.connectionStart }, async (context, { body }) => {
    const { tenantId } = await authorize(runtime, context, "admin");
    return here().start(tenantId, body.provider);
  });

  routes.add({ method: "post", path: "/v1/panel/connections/finish", summary: "Takes what the provider sent the person back with", door: "staff", body: finishBody, answer: answers.connectionFinish }, async (context, { body }) => {
    const { tenantId, actor } = await authorize(runtime, context, "admin");
    const { state, code, account } = body;
    const done = await here().finish(tenantId, { state, code, ...(account === undefined ? {} : { account }) });
    logger.info("An account was connected", { tenantId, actor, provider: done.provider });
    return done;
  });

  routes.add({ method: "delete", path: "/v1/panel/connections/:provider", summary: "Disconnects an account", door: "staff", status: 204 }, async (context, { param }) => {
    const { tenantId, actor } = await authorize(runtime, context, "admin");
    await here().disconnect(tenantId, param("provider"));
    logger.info("An account was disconnected", { tenantId, actor, provider: param("provider") });
  });
}
