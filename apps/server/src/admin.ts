/**
 * What is done by hand on a server:
 *   node apps/server/src/admin.ts migrate
 *   node apps/server/src/admin.ts create-business   (with BUSINESS_ID, BUSINESS_NAME, BUSINESS_ABOUT, OWNER_EMAIL and SITE_URL)
 */
import { AppError } from "@ai-agents/contracts";
import { toAppError } from "@ai-agents/core";
import { boot } from "./boot.ts";
import { createBusiness } from "./business.ts";
import { readConfig } from "./config.ts";
import { brightHome } from "./demo/bright-home.ts";

const [command] = process.argv.slice(2);
try {
  if (command !== "migrate" && command !== "create-business") throw new AppError("invalid_input", 'The command is "migrate" or "create-business"');
  const config = readConfig();
  if (config.DATABASE_URL === undefined) throw new AppError("invalid_input", "Configuration: DATABASE_URL is missing: without it there is nowhere to keep it");
  // Booting brings the database up to date.
  const { db, assembly } = await boot(config, brightHome);
  try {
    if (command === "create-business") {
      const { env } = process;
      const created = await createBusiness(assembly, {
        id: env.BUSINESS_ID ?? "",
        name: env.BUSINESS_NAME ?? "",
        about: env.BUSINESS_ABOUT ?? "",
        ownerEmail: env.OWNER_EMAIL ?? "",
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
