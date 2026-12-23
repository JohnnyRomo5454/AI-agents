/** `npm run demo:receptionist`: the calls in the terminal, and then in a page that shows and reads them aloud. No accounts and no keys. */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { openBrightHome } from "@ai-agents/support/testing";
import { pageOf } from "./page.ts";
import { recordCalls } from "./record.ts";

const print = (line = ""): void => console.log(line);
const port = Number(process.env.PORT ?? 3002);
const root = join(import.meta.dirname, "../../..");

const { knowledge, close } = await openBrightHome();
const page = await pageOf(await recordCalls(knowledge, print));
await close();
const file = join(root, ".data/demo/receptionist.html");
await mkdir(join(root, ".data/demo"), { recursive: true });
await writeFile(file, page);

const server = createServer((_, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(page);
});
server.on("error", (error: NodeJS.ErrnoException) => {
  print(error.code === "EADDRINUSE" ? `\nThe port ${port} is in use. Open the file, or choose another: PORT=4002 npm run demo:receptionist\n  ${file}` : error.message);
  process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () => {
  const url = `http://localhost:${port}`;
  print(`
  See the calls:  ${url}
  The same page:  ${file}

  "Voice on" reads them with the voices of your browser.
  Ctrl+C to stop.
`);
  // Only for somebody who is looking.
  if (!process.stdout.isTTY || process.env.CI !== undefined || process.env.NO_OPEN !== undefined) return;
  const [command, ...args] = process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["cmd", "/c", "start", ""] : ["xdg-open"];
  spawn(command ?? "", [...args, url], { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
});
