/**
 * The assistants of a business: edit, try the draft, check that nothing got worse, publish and go back. A published
 * version never changes, and a conversation keeps the one it started with.
 */
import { AppError, type AgentBlueprint, type AgentEvent, type ModelMessage, type Tool, type TenantId } from "@ai-agents/contracts";
import { z } from "zod";
import type { Runtime } from "../runtime.ts";
import { authorize } from "./auth.ts";
import { limit } from "./limits.ts";
import type { Routes } from "./routes.ts";
import * as answers from "./schemas.ts";

const names = z.array(z.string().max(100)).max(50);
/** The same limits that the storage checks when it saves: here only the shape, so a wrong one says where. */
const draftSchema = z.object({
  name: z.string().max(100),
  purpose: z.string().max(2000),
  instructions: z.string().max(20_000),
  tone: z.string().max(500),
  languages: z.array(answers.language).min(1),
  tools: names,
  collections: names,
  limits: z.object({ maxSteps: z.int().min(1).max(20), maxToolCalls: z.int().min(0).max(50), maxCostUsd: z.number().positive().max(5), timeoutMs: z.int().min(1000).max(300_000) }),
  handoff: z.object({ maxUnanswered: z.int().min(1).max(10), sensitiveTopics: z.array(z.string().max(200)).max(100), message: z.object({ en: z.string().max(1000), es: z.string().max(1000) }) }),
  greeting: z.object({ en: z.string().max(1000), es: z.string().max(1000) }),
});
const publishBody = z.object({ draft: draftSchema, expectedVersion: z.int().min(1) });
const rollbackBody = z.object({ version: z.int().min(1), expectedVersion: z.int().min(1) });
const tryBody = z.object({
  draft: draftSchema,
  language: answers.language,
  messages: z.array(z.object({ role: z.enum(["customer", "agent"]), text: z.string().min(1).max(4000) })).min(1).max(40),
});
const evaluateBody = z.object({ draft: draftSchema });

/** A tool that changes something or reaches somebody only pretends, in a draft. */
export const simulated = (tool: Tool): Tool =>
  tool.effect === "read" ? tool : { ...tool, run: async () => ({ status: "simulated", note: "This is a test of a draft: nothing was done." }) };

export function agentRoutes(routes: Routes, runtime: Runtime): void {
  const { storage } = runtime;

  const latestOf = async (tenantId: TenantId, agentId: string): Promise<AgentBlueprint> => {
    const blueprint = await storage.forTenant(tenantId, (store) => store.agents.get(agentId));
    if (blueprint === null) throw new AppError("not_found", "There is no such assistant");
    return blueprint;
  };

  /** Refuses when somebody else published in between: what they changed would be lost without anybody noticing. */
  const save = (tenantId: TenantId, blueprint: Omit<AgentBlueprint, "version" | "tenantId">, expectedVersion: number): Promise<number> =>
    storage.forTenant(tenantId, async (store) => {
      const { version } = await store.agents.save(blueprint);
      // Thrown inside the transaction, so nothing is kept.
      if (version !== expectedVersion + 1) throw new AppError("conflict", "Somebody else published a version meanwhile. Load it and make your change again");
      return version;
    });

  const draftOf = async (tenantId: TenantId, agentId: string, draft: z.infer<typeof draftSchema>): Promise<AgentBlueprint> => {
    const current = await latestOf(tenantId, agentId);
    const unknown = draft.tools.find((name) => !runtime.toolList.some((tool) => tool.name === name));
    if (unknown !== undefined) throw new AppError("invalid_input", `There is no tool "${unknown}"`);
    return { ...draft, id: current.id, tenantId, version: current.version };
  };

  routes.add({ method: "get", path: "/v1/panel/agents", summary: "The assistants, and what they can be given", door: "staff", answer: answers.agentList }, async (context) => {
    const { tenantId } = await authorize(runtime, context, "read");
    return storage.forServer(tenantId, async (store, server) => ({
      items: (await server.panel.agents()).map(({ version, createdAt, blueprint: { tenantId: _, ...blueprint } }) => ({ version, createdAt, blueprint })),
      tools: runtime.toolList.map(({ name, description, effect, approval }) => ({ name, description, effect, approval })),
      collections: [...new Set((await store.knowledge.list({}, { limit: 200 })).items.map(({ collection }) => collection))].sort(),
    }));
  });

  routes.add({ method: "get", path: "/v1/panel/agents/:id/versions", summary: "Every published version of an assistant, the latest first", door: "staff", answer: answers.versionList }, async (context, { param }) => {
    const { tenantId } = await authorize(runtime, context, "read");
    const versions = await storage.forServer(tenantId, (_, server) => server.panel.versions(param("id")));
    if (versions.length === 0) throw new AppError("not_found", "There is no such assistant");
    return {
      items: versions.map(({ version, createdAt, blueprint: { tenantId: _, ...blueprint } }) => ({ version, createdAt, blueprint })),
      canEvaluate: runtime.evaluations?.(tenantId, param("id")) !== undefined,
    };
  });

  routes.add({ method: "post", path: "/v1/panel/agents/:id/publish", summary: "Publishes the draft as a new version, for the conversations from now on", door: "staff", body: publishBody, answer: answers.published }, async (context, { body, param }) => {
    const { tenantId, actor } = await authorize(runtime, context, "admin");
    const { tenantId: _, version: _v, ...blueprint } = await draftOf(tenantId, param("id"), body.draft);
    const version = await save(tenantId, blueprint, body.expectedVersion);
    runtime.logger.info("An assistant was published", { tenantId, agentId: param("id"), version, actor });
    return { version };
  });

  routes.add({ method: "post", path: "/v1/panel/agents/:id/rollback", summary: "Publishes an earlier version again", door: "staff", body: rollbackBody, answer: answers.published }, async (context, { body, param }) => {
    const { tenantId, actor } = await authorize(runtime, context, "admin");
    const old = await storage.forTenant(tenantId, (store) => store.agents.get(param("id"), body.version));
    if (old === null) throw new AppError("not_found", "There is no such version");
    const { tenantId: _, version: _v, ...blueprint } = old;
    const version = await save(tenantId, blueprint, body.expectedVersion);
    runtime.logger.info("An assistant went back to an earlier version", { tenantId, agentId: param("id"), from: body.version, version, actor });
    return { version };
  });

  routes.add({ method: "post", path: "/v1/panel/agents/:id/try", summary: "Talks to the draft. Tools that change something only pretend", door: "staff", body: tryBody, answer: answers.tryResult }, async (context, { body, param }) => {
    const { tenantId } = await authorize(runtime, context, "write");
    // Each try costs money, also when nobody reads it.
    await limit(runtime, tenantId, `try:${tenantId}`, runtime.settings.limits.visitorPerMinute);
    const blueprint = await draftOf(tenantId, param("id"), body.draft);
    const { messages, language } = body;
    const last = messages.at(-1);
    if (last?.role !== "customer") throw new AppError("invalid_input", "The last message must be from the customer");
    const history = messages
      .slice(0, -1)
      .map((message): ModelMessage => (message.role === "customer" ? { role: "user", parts: [{ type: "text", text: message.text }] } : { role: "assistant", text: message.text, toolCalls: [] }));
    const run = runtime.draftEngine(runtime.toolList.map(simulated)).run({
      runId: runtime.ids("try"),
      conversationId: runtime.ids("draft"),
      blueprint,
      language,
      history,
      message: last.text,
    });
    const tools: { name: string; ok: boolean; simulated: boolean }[] = [];
    let handoff: Extract<AgentEvent, { type: "handoff" }>["reason"] | null = null;
    let approval: string | null = null;
    let result: Extract<AgentEvent, { type: "finished" }>["result"] | undefined;
    for await (const event of run) {
      if (event.type === "tool_finished") tools.push({ name: event.tool, ok: event.ok, simulated: runtime.toolList.find((tool) => tool.name === event.tool)?.effect !== "read" });
      else if (event.type === "handoff") handoff = event.reason;
      else if (event.type === "approval_needed") approval = event.approval.description;
      else if (event.type === "finished") result = event.result;
    }
    if (result === undefined) throw new AppError("internal", "The run ended without a result");
    if (result.costUsd > 0) {
      await storage.forTenant(tenantId, (store) => store.costs.add({ kind: "model", provider: "agent", model: blueprint.id, costUsd: result.costUsd, at: runtime.clock.now().toISOString() }));
    }
    return { text: result.text, citations: result.citations, tools, handoff, approval, costUsd: result.costUsd };
  });

  routes.add({ method: "post", path: "/v1/panel/agents/:id/evaluate", summary: "Runs the test cases with the published version and with the draft, and says what got worse", door: "staff", body: evaluateBody, answer: answers.evaluation }, async (context, { body, param }) => {
    const { tenantId } = await authorize(runtime, context, "admin");
    await limit(runtime, tenantId, `evaluate:${tenantId}`, 4);
    const draft = await draftOf(tenantId, param("id"), body.draft);
    const evaluate = runtime.evaluations?.(tenantId, param("id"));
    if (evaluate === undefined) throw new AppError("not_supported", "This assistant has no test cases yet");
    const published = await latestOf(tenantId, param("id"));
    const before = await evaluate(published);
    const after = await evaluate(draft);
    const failedBefore = new Set(before.failed.map(({ id }) => id));
    const failedAfter = new Set(after.failed.map(({ id }) => id));
    return {
      cases: before.cases,
      before: { passed: before.passed, failed: before.failed },
      after: { passed: after.passed, failed: after.failed },
      worse: after.failed.filter(({ id }) => !failedBefore.has(id)),
      better: [...failedBefore].filter((id) => !failedAfter.has(id)),
      notRun: after.notRun,
      model: after.model,
    };
  });
}
