/** `npm run demo:panel`: builds the panel and serves it with two invented businesses. Nothing to install, no keys. */
import { randomBytes } from "node:crypto";
import { buildPanel } from "./build.ts";
import { openWorld, PASSWORD } from "./world.ts";

const port = Number(process.env.PORT ?? 3000);
console.log("Building the panel…");
const panel = await buildPanel();
console.log("Writing a month of activity of two invented businesses (about a minute)…");
const world = await openWorld({ serverSecret: process.env.SERVER_SECRET ?? randomBytes(32).toString("base64url") });
const { url, stop } = await world.serve(port, panel);

console.log(`\nThe panel: ${url}/panel/`);
console.log("Choose a demo account on the screen, or sign in with:");
for (const { business, email, role } of world.assembly.runtime.demoAccounts) console.log(`  ${business.padEnd(14)} ${email.padEnd(28)} ${PASSWORD}  (${role})`);
console.log("\nCtrl+C stops it.");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void stop().then(world.close).then(() => process.exit(0)));
}
