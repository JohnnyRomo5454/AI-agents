/** `npm run dev`: everything in one process, without accounts. With DATABASE_URL and ROLE, as it runs in production. */
import { existsSync, readFileSync } from "node:fs";
import { toAppError } from "@ai-agents/core";
import { readConfig } from "./config.ts";
import { readPanel } from "./http/panel-files.ts";
import { start } from "./start.ts";

const print = (line = ""): void => console.log(line);

try {
  const config = readConfig();
  const widget = existsSync(config.WIDGET_FILE) ? readFileSync(config.WIDGET_FILE, "utf8") : undefined;
  const panel = await readPanel(config.PANEL_DIR);
  const running = await start(config, { ...(widget === undefined ? {} : { widget }), ...(panel === undefined ? {} : { panel }) });
  const { url, demo } = running;

  print(url === undefined ? "The worker is running." : `\nListening on ${url}  (API: ${url}/v1/openapi.json)`);
  if (url !== undefined && panel !== undefined) print(`The panel: ${url}/panel/`);
  if (demo !== undefined) {
    print(`
Demo business "Bright Home", with a mock model and nothing to pay. The website with the widget is in: npm run demo:support
  Widget key:  ${demo.widgetKey}
  Panel user:  ${demo.owner.email}  /  ${demo.owner.password}  (business: ${demo.owner.business})

Talk to the agent from another terminal:
  TOKEN=$(curl -s ${url}/v1/widget/session -H 'origin: ${url}' -d '{"key":"${demo.widgetKey}"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')
  curl -s ${url}/v1/widget/messages -H "authorization: Bearer $TOKEN" -d '{"id":"m1","text":"How much is the oven cleaning?"}'
  curl -N ${url}/v1/widget/events -H "authorization: Bearer $TOKEN"
`);
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void running.stop().then(() => process.exit(0)));
  }
} catch (cause) {
  console.error(toAppError(cause).message);
  process.exitCode = 1;
}
