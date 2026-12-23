/** Creates the invented business with everything needed to talk to its agent. Running it again changes nothing. */
import type { PostgresJobWorker } from "@ai-agents/storage";
import type { Assembly } from "../create.ts";
import { widgetKey } from "../http/widget.ts";
import { hashPassword } from "../secrets.ts";
import { DEMO_TENANT, demoBlueprint, demoDocuments } from "./business.ts";

export interface Demo {
  widgetKey: string;
  /** A test user of the panel. It only exists in the demo. */
  owner: { business: string; email: string; password: string };
}

export const DEMO_OWNER = { business: DEMO_TENANT, email: "owner@bright-home.test", password: "demo-password" };

export async function seedDemo({ runtime, knowledge }: Assembly, worker: PostgresJobWorker, origins: readonly string[]): Promise<Demo> {
  const { storage } = runtime;
  await storage.saveTenant(DEMO_TENANT, { name: "Bright Home", dailyBudgetUsd: 5, retentionDays: 90 });
  // The documents go first: an agent cannot be saved with a collection that does not exist.
  for (const { title, text } of demoDocuments) {
    await knowledge.ingest(DEMO_TENANT, { collection: "public", title, type: "markdown", content: new TextEncoder().encode(text) });
  }
  const passwordHash = await hashPassword(DEMO_OWNER.password);
  await storage.forServer(DEMO_TENANT, async ({ agents }, server) => {
    if ((await agents.get(demoBlueprint.id)) === null) await agents.save(demoBlueprint);
    await server.widgetKeys.save({ id: "demo", agentId: demoBlueprint.id, allowedOrigins: [...origins] });
    if ((await server.users.byEmail(DEMO_OWNER.email)) === null) {
      await server.users.save({ id: "demo-owner", email: DEMO_OWNER.email, name: "Demo owner", passwordHash, role: "owner" });
    }
  });
  await worker.runDue();
  return { widgetKey: widgetKey(DEMO_TENANT, "demo"), owner: DEMO_OWNER };
}
