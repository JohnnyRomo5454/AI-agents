/** `npm run demo:support`: the website of an invented company with its assistant. No accounts, no keys, nothing to install. */
import { spawn } from "node:child_process";
import { toAppError } from "@ai-agents/core";
import { startDemo } from "./demo.ts";
import { startTeammate } from "./teammate.ts";

const print = (line = ""): void => console.log(line);
const port = (name: string, otherwise: number): number => Number(process.env[name] ?? otherwise);

/** Only for somebody who is looking: never in a test or in a server. */
function openBrowser(url: string): void {
  if (!process.stdout.isTTY || process.env.CI !== undefined || process.env.NO_OPEN !== undefined) return;
  const [command, ...args] = process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["cmd", "/c", "start", ""] : ["xdg-open"];
  // Without a desktop there is nothing to open, and the address is already on the screen.
  spawn(command ?? "", [...args, url], { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
}

try {
  print("Loading the documents of Bright Home, an invented company...");
  const { site, server, demo, stop } = await startDemo({ sitePort: port("SITE_PORT", 3001), serverPort: port("PORT", 3000) });
  const leave = await startTeammate(server, demo);
  print(`
  The website:  ${site}   (in Spanish: ${site}/es/)

  Try:  How much is a deep cleaning?
        How late can I cancel for free?
        When is my visit JOB-1042?        its email is laura@example.test
        I want a quote for Friday
        Do you clean swimming pools?      it does not know, and it says so

        Talk to a person                  a script of the demo answers as the team

  The model is a mock that follows rules. Everything around it is what a real one would use.

  Ctrl+C to stop.
`);
  openBrowser(site);
  const end = async (): Promise<void> => {
    leave();
    await stop();
    process.exit(0);
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void end());
} catch (cause) {
  console.error((cause as { code?: string }).code === "EADDRINUSE" ? "The port is in use. Choose others: PORT=4000 SITE_PORT=4001 npm run demo:support" : toAppError(cause).message);
  process.exit(1);
}
