/** Creates an invented business with everything needed to talk to its agent. Running it again changes nothing. */
import type { AgentBlueprint, ModelProvider, TenantId, Tool } from "@ai-agents/contracts";
import type { ModelPrices } from "@ai-agents/core";
import type { Knowledge, Tunings } from "@ai-agents/knowledge";
import type { PostgresJobWorker } from "@ai-agents/storage";
import type { Assembly, DocumentParts, RuntimeParts, ToolHelp } from "../create.ts";
import { widgetKey } from "../http/widget.ts";
import { hashPassword } from "../secrets.ts";

type NewDocument = Parameters<Knowledge["ingest"]>[1];

/** What a business brings. The server knows nothing else about it. */
export interface DemoBusiness {
  tenantId: TenantId;
  name: string;
  blueprint: Omit<AgentBlueprint, "tenantId" | "version">;
  /** From the oldest to the newest: when two contradict each other, the newest is right. */
  documents: () => NewDocument[];
  tools: (help: ToolHelp) => Tool[];
  model: () => ModelProvider;
  /** When it also sends documents to be read. */
  reader?: () => DocumentParts;
  /** The test cases of its assistants, to check a draft before publishing. */
  evaluations?: RuntimeParts["evaluations"];
  prices: ModelPrices;
  tunings: Tunings;
}

export interface Demo {
  widgetKey: string;
  /** A test user of the panel. It only exists in the demo. */
  owner: { business: string; email: string; password: string };
}

const PASSWORD = "demo-password";

export async function seedDemo({ runtime, knowledge }: Assembly, worker: PostgresJobWorker, origins: readonly string[], business: DemoBusiness): Promise<Demo> {
  const { storage } = runtime;
  const { tenantId, name, blueprint } = business;
  const email = `owner@${tenantId}.test`;
  await storage.saveTenant(tenantId, { name, dailyBudgetUsd: 5, retentionDays: 90 });
  // The documents go first: an agent cannot be saved with a collection that does not exist.
  for (const document of business.documents()) await knowledge.ingest(tenantId, document);
  const passwordHash = await hashPassword(PASSWORD);
  await storage.forServer(tenantId, async ({ agents }, server) => {
    if ((await agents.get(blueprint.id)) === null) await agents.save(blueprint);
    await server.widgetKeys.save({ id: "demo", agentId: blueprint.id, allowedOrigins: [...origins] });
    if ((await server.users.byEmail(email)) === null) await server.users.save({ id: "demo-owner", email, name: "Demo owner", passwordHash, role: "owner" });
  });
  await worker.runDue();
  return { widgetKey: widgetKey(tenantId, "demo"), owner: { business: tenantId, email, password: PASSWORD } };
}
