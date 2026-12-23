/** Warns the business when what it spends today gets close to its cap. Once a day, however many runs cross it. */
import type { Job, TenantId } from "@ai-agents/contracts";
import { budgetOf } from "../http/panel.ts";
import type { Runtime } from "../runtime.ts";

export const BUDGET_ALERT = "budget_alert";

export async function noteSpending(runtime: Runtime, tenantId: TenantId): Promise<void> {
  const { dailyBudgetUsd, alertShare, spentTodayUsd } = await budgetOf(runtime, tenantId);
  if (spentTodayUsd < dailyBudgetUsd * alertShare) return;
  const day = runtime.clock.now().toISOString().slice(0, 10);
  await runtime.storage.forTenant(tenantId, (store) => store.jobs.enqueue({ type: BUDGET_ALERT, payload: { day }, dedupeKey: `budget:${day}` }));
}

export async function sendBudgetAlert(runtime: Runtime, { tenantId }: Job): Promise<void> {
  const { dailyBudgetUsd, spentTodayUsd } = await budgetOf(runtime, tenantId);
  await runtime.alerts.send({
    level: "warning",
    title: "The daily budget is almost used up",
    message: `$${spentTodayUsd.toFixed(2)} of $${dailyBudgetUsd.toFixed(2)} were spent today`,
    tenantId,
  });
}
