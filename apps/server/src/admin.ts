/**
 * What is done by hand on a server:
 *   node apps/server/src/admin.ts migrate
 *   node apps/server/src/admin.ts create-business   (with BUSINESS_ID, BUSINESS_NAME, BUSINESS_ABOUT, OWNER_NAME, OWNER_EMAIL and SITE_URL)
 *   node apps/server/src/admin.ts new-password      (with TENANT_ID and EMAIL, for an owner who forgot theirs)
 *   node apps/server/src/admin.ts dead-jobs         (with TENANT_ID)
 *   node apps/server/src/admin.ts retry-job         (with TENANT_ID and JOB_ID)
 */
import { AppError, type TenantId } from "@ai-agents/contracts";
import { toAppError } from "@ai-agents/core";
import { boot } from "./boot.ts";
import { createBusiness } from "./business.ts";
import { readConfig } from "./config.ts";
import { brightHome } from "./demo/bright-home.ts";
import { replacePassword } from "./passwords.ts";

const COMMANDS = ["migrate", "create-business", "new-password", "dead-jobs", "retry-job"];
const OF_A_BUSINESS = ["new-password", "dead-jobs", "retry-job"];
const [command = ""] = process.argv.slice(2);
try {
  if (!COMMANDS.includes(command)) throw new AppError("invalid_input", `The command is one of: ${COMMANDS.join(", ")}`);
  const config = readConfig();
  if (config.DATABASE_URL === undefined) throw new AppError("invalid_input", "Configuration: DATABASE_URL is missing: without it there is nowhere to keep it");
  // Booting brings the database up to date.
  const { db, assembly } = await boot(config, brightHome);
  try {
    const tenantId = (process.env.TENANT_ID ?? "") as TenantId;
    if (OF_A_BUSINESS.includes(command)) {
      if (tenantId === "") throw new AppError("invalid_input", "TENANT_ID is missing: the id of the business");
      // A name written wrong would look like a business with nothing to fix.
      if ((await assembly.runtime.storage.getTenant(tenantId)) === null) throw new AppError("not_found", `There is no business ${tenantId}`);
    }
    if (command === "new-password") {
      const password = await replacePassword(assembly.runtime, tenantId, { email: process.env.EMAIL ?? "" });
      console.log(`New password, shown only now: ${password}`);
    }
    if (command === "dead-jobs") {
      const { items } = await assembly.runtime.storage.forTenant(tenantId, (store) => store.jobs.listDead({}));
      if (items.length === 0) console.log("No job failed for good.");
      for (const { id, type, error, conversationId } of items) console.log(`${id}  ${type}  ${conversationId ?? "-"}  ${error}`);
    }
    if (command === "retry-job") {
      await assembly.runtime.storage.forTenant(tenantId, (store) => store.jobs.retry(process.env.JOB_ID ?? ""));
      console.log("It is queued again.");
    }
    if (command === "create-business") {
      const { env } = process;
      const created = await createBusiness(assembly, {
        id: env.BUSINESS_ID ?? "",
        name: env.BUSINESS_NAME ?? "",
        about: env.BUSINESS_ABOUT ?? "",
        ownerEmail: env.OWNER_EMAIL ?? "",
        ...(env.OWNER_NAME === undefined ? {} : { ownerName: env.OWNER_NAME }),
        site: env.SITE_URL ?? "",
        ...(env.DAILY_BUDGET_USD === undefined ? {} : { dailyBudgetUsd: env.DAILY_BUDGET_USD }),
      });
      console.log(`Widget key: ${created.widgetKey}`);
      console.log(created.password === undefined ? "The owner already existed: their password did not change." : `Password of the owner, shown only now: ${created.password}`);
    }
  } finally {
    await db.close();
  }
} catch (cause) {
  console.error(toAppError(cause).message);
  process.exitCode = 1;
}
