/** `npm run demo:panel`: builds the panel and serves it with two invented businesses. Nothing to install, no keys. */
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { buildPanel } from "./build.ts";
import { folderSecret, openWorld, PASSWORD } from "./world.ts";

const port = Number(process.env.PORT ?? 3000);
console.log("Building the panel…");
const panel = await buildPanel();
console.log("Writing a month of activity of two invented businesses (about a minute)…");
// With PANEL_DATA, the folder that `npm run seed` wrote, and what is done in the panel stays there.
const folder = process.env.PANEL_DATA === undefined ? undefined : resolve(process.env.INIT_CWD ?? process.cwd(), process.env.PANEL_DATA);
const world = await openWorld(folder === undefined ? { serverSecret: randomBytes(32).toString("base64url") } : { folder, serverSecret: await folderSecret(folder) });
const { url, stop } = await world.serve(port, panel);

console.log(`\nThe panel: ${url}/panel/`);
console.log("Choose a demo account on the screen, or sign in with:");
for (const { business, email, role } of world.assembly.runtime.demoAccounts) console.log(`  ${business.padEnd(14)} ${email.padEnd(28)} ${PASSWORD}  (${role})`);
console.log("\nCtrl+C stops it.");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void stop().then(world.close).then(() => process.exit(0)));
}
