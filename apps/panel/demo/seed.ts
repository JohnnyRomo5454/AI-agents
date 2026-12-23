/**
 * `npm run seed`: writes the two invented businesses and their month of activity into a database. With
 * DATABASE_URL into that Postgres, which must be one of a demo: their passwords are public. Without it into
 * the folder `.data/panel`. A business that is already there is left as it is.
 */
import { join } from "node:path";
import { folderSecret, openWorld, PASSWORD } from "./world.ts";

const databaseUrl = process.env.DATABASE_URL;
const folder = join(import.meta.dirname, "../../../.data/panel");
const serverSecret = databaseUrl === undefined ? await folderSecret(folder) : process.env.SERVER_SECRET;
if (serverSecret === undefined) throw new Error("SERVER_SECRET is missing: the server must later use the same one");

const world = await openWorld({ ...(databaseUrl === undefined ? { folder } : { databaseUrl }), serverSecret });
console.log(world.seeded ? "Seeded two invented businesses." : "Both businesses were already there: nothing changed.");
for (const { business, email, role } of world.assembly.runtime.demoAccounts) console.log(`  ${business.padEnd(14)} ${email.padEnd(28)} ${PASSWORD}  (${role})`);
console.log(databaseUrl === undefined ? "\nTo see them: PANEL_DATA=.data/panel npm run demo:panel" : "\nTo see them: npm run build:panel, then npm run dev with the same DATABASE_URL and SERVER_SECRET");
await world.close();
