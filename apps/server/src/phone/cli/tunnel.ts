/**
 * An https address for this computer, for as long as a trial lasts and without an account. Made for this, and not for
 * the phone of a customer: https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/
 */
import { spawn } from "node:child_process";
import { AppError } from "@ai-agents/contracts";

export interface Tunnel {
  url: string;
  close: () => void;
}
/** Undefined when the program that opens it is not installed. */
export type OpenTunnel = (port: number) => Promise<Tunnel | undefined>;

export interface TunnelOptions {
  command?: string;
  argsFor?: (port: number) => string[];
  timeoutMs?: number;
}

const ADDRESS = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;
const WITHIN_MS = 40_000;

export const openTunnel =
  ({ command = "cloudflared", argsFor = (port) => ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], timeoutMs = WITHIN_MS }: TunnelOptions = {}): OpenTunnel =>
  (port) =>
    new Promise((resolve, reject) => {
      const program = spawn(command, argsFor(port), { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      let said = "";
      const close = (): void => void program.kill();
      const fail = (reason: string): void => {
        close();
        const last = said.trim().split("\n").slice(-3).join("\n");
        reject(new AppError("unavailable", `${command} did not open an address: ${reason}${last === "" ? "" : `\n${last}`}`));
      };
      const waiting = setTimeout(() => fail(`it took more than ${timeoutMs / 1000} seconds`), timeoutMs);
      const listen = (chunk: Buffer): void => {
        // What it goes on saying is not kept.
        if (said.length > 100_000) return;
        said += chunk.toString("utf8");
        const [url] = ADDRESS.exec(said) ?? [];
        if (url === undefined) return;
        clearTimeout(waiting);
        resolve({ url, close });
      };
      program.stdout.on("data", listen);
      program.stderr.on("data", listen);
      program.once("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(waiting);
        if (error.code === "ENOENT") resolve(undefined);
        else fail(error.message);
      });
      program.once("exit", (code) => {
        clearTimeout(waiting);
        // Later than the address, nobody is waiting for this anymore.
        fail(`it ended with ${code ?? "a signal"}`);
      });
    });
