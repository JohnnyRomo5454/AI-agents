import { AppError, type AgentBlueprint, type Language, type TenantStore } from "@ai-agents/contracts";
import { z } from "zod";
import { json, nowOf, type Tenant } from "./tenant.ts";

/** What exists, so an agent cannot be saved asking for something else. */
export interface BlueprintCatalog {
  /** Names of the tool registry. */
  tools: readonly string[];
}

const filled = (max: number) => z.string().trim().min(1).max(max);
const names = z.array(filled(100)).max(50).refine((list) => new Set(list).size === list.length, "repeated names");
const IS_AI = /\b(?:AI|IA|artificial intelligence|inteligencia artificial)\b/i;

const blueprintSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, "use lowercase letters, numbers and hyphens"),
    name: filled(100),
    purpose: filled(2000),
    instructions: z.string().max(20_000),
    tone: filled(500),
    languages: z.array(z.enum(["en", "es"] satisfies Language[])).min(1).refine((list) => new Set(list).size === list.length, "repeated languages"),
    tools: names,
    collections: names,
    limits: z.object({
      maxSteps: z.int().min(1).max(20),
      maxToolCalls: z.int().min(0).max(50),
      maxCostUsd: z.number().positive().max(5),
      timeoutMs: z.int().min(1000).max(300_000),
    }),
    handoff: z.object({
      maxUnanswered: z.int().min(1).max(10),
      sensitiveTopics: z.array(filled(200)).max(100),
      message: z.object({ en: z.string().max(1000), es: z.string().max(1000) }),
    }),
    greeting: z.object({ en: z.string().max(1000), es: z.string().max(1000) }),
  })
  .superRefine(({ languages, greeting, handoff }, context) => {
    for (const language of languages) {
      if (!IS_AI.test(greeting[language])) {
        context.addIssue({ code: "custom", path: ["greeting", language], message: "must say that it is an AI assistant" });
      }
      if (handoff.message[language].trim() === "") {
        context.addIssue({ code: "custom", path: ["handoff", "message", language], message: "is empty" });
      }
    }
  });

function missing(kind: string, wanted: readonly string[], existing: readonly string[]): string[] {
  return wanted.filter((name) => !existing.includes(name)).map((name) => `${kind}: "${name}" does not exist`);
}

/** The ones with some document. */
async function collectionsOf(tenant: Tenant): Promise<string[]> {
  const { rows } = await tenant.query<{ collection: string }>("select distinct collection from knowledge_documents where tenant_id = $1");
  return rows.map(({ collection }) => collection);
}

export function agentsOf(tenant: Tenant, catalog: BlueprintCatalog): TenantStore["agents"] {
  return {
    get: async (id, version) => {
      const { rows } = await tenant.query<{ blueprint: AgentBlueprint }>(
        `select blueprint from agent_versions
         where tenant_id = $1 and agent_id = $2 and ($3::int is null or version = $3::int)
         order by version desc limit 1`,
        id,
        version ?? null,
      );
      return rows[0]?.blueprint ?? null;
    },

    save: async (input) => {
      const parsed = blueprintSchema.safeParse(input);
      const problems = parsed.success
        ? [
            ...missing("tools", parsed.data.tools, catalog.tools),
            ...missing("collections", parsed.data.collections, await collectionsOf(tenant)),
          ]
        : parsed.error.issues.map(({ path, message }) => `${path.join(".")}: ${message}`);
      if (!parsed.success || problems.length > 0) throw new AppError("invalid_input", `The agent is not valid. ${problems.join("; ")}`);

      // The row of the agent puts two people who save at the same time in line.
      const { rows } = await tenant.query<{ version: number }>(
        `insert into agents (tenant_id, id, latest_version) values ($1, $2, 1)
         on conflict (tenant_id, id) do update set latest_version = agents.latest_version + 1
         returning latest_version as version`,
        parsed.data.id,
      );
      const blueprint: AgentBlueprint = { ...parsed.data, tenantId: tenant.id, version: rows[0]?.version ?? 1 };
      await tenant.query(
        "insert into agent_versions (tenant_id, agent_id, version, blueprint, created_at) values ($1, $2, $3::int, $4::jsonb, $5::timestamptz)",
        blueprint.id,
        blueprint.version,
        json(blueprint),
        nowOf(tenant),
      );
      return blueprint;
    },
  };
}
