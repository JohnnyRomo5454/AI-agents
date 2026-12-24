/**
 * `npm run demo:all`: the whole story (story.ts), and then the panel to look at what it left. With `-- --exit` it
 * ends after the story. Nothing to install, no keys.
 */
import { randomBytes } from "node:crypto";
import { buildPanel } from "./build.ts";
import { playDay } from "./story.ts";
import { openWorld, PASSWORD } from "./world.ts";

const stays = !process.argv.includes("--exit");
const panel = stays ? await buildPanel() : undefined;
const world = await openWorld({ serverSecret: randomBytes(32).toString("base64url"), history: false, logLevel: "error" });
await playDay(world, (line) => console.log(line));

if (panel === undefined) {
  await world.close();
} else {
  const { url, stop } = await world.serve(Number(process.env.PORT ?? 3000), panel);
  console.log(`\nSee it in the panel: ${url}/panel/  (owner@bright-home.test / ${PASSWORD})`);
  console.log("Ctrl+C stops it.");
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void stop().then(world.close).then(() => process.exit(0)));
  }
}
