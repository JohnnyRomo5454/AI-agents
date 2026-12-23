/**
 * `npm run seed`: writes the two invented businesses and their month of activity into a database, to run the
 * server on them. With DATABASE_URL into that Postgres; without it into the folder `.data/panel`.
 * A business that is already there is left as it is.
 */
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { openWorld, PASSWORD } from "./world.ts";

const databaseUrl = process.env.DATABASE_URL;
const folder = join(import.meta.dirname, "../../../.data/panel");
if (databaseUrl === undefined) await mkdir(folder, { recursive: true });
if (databaseUrl !== undefined && process.env.SERVER_SECRET === undefined) throw new Error("SERVER_SECRET is missing: the server must later use the same one");

const world = await openWorld({
  ...(databaseUrl === undefined ? { folder } : { databaseUrl }),
  serverSecret: process.env.SERVER_SECRET ?? randomBytes(32).toString("base64url"),
});
console.log(world.seeded ? "Seeded two invented businesses." : "Both businesses were already there: nothing changed.");
for (const { business, email, role } of world.assembly.runtime.demoAccounts) console.log(`  ${business.padEnd(14)} ${email.padEnd(28)} ${PASSWORD}  (${role})`);
await world.close();
