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
  /** How long to wait for it to say that it is connected, before trying the address anyway. */
  connectMs?: number;
  /** Between connected and first use: asked too soon, a computer can remember for a while that the name is not there. */
  settleMs?: number;
}

const ADDRESS = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;
const CONNECTED = /Registered tunnel connection/;
const WITHIN_MS = 40_000;
const CONNECT_MS = 20_000;
const SETTLE_MS = 10_000;

export const openTunnel =
  ({ command = "cloudflared", argsFor = (port) => ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], timeoutMs = WITHIN_MS, connectMs = CONNECT_MS, settleMs = SETTLE_MS }: TunnelOptions = {}): OpenTunnel =>
  (port) =>
    new Promise((resolve, reject) => {
      const program = spawn(command, argsFor(port), { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      let said = "";
      let connecting: NodeJS.Timeout | undefined;
      let settling: NodeJS.Timeout | undefined;
      let isSettling = false;
      const stopWaiting = (): void => {
        clearTimeout(waiting);
        clearTimeout(connecting);
        clearTimeout(settling);
      };
      const close = (): void => void program.kill();
      const fail = (reason: string): void => {
        stopWaiting();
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
        if (url === undefined || isSettling) return;
        clearTimeout(waiting);
        const settle = (): void => {
          isSettling = true;
          clearTimeout(connecting);
          settling = setTimeout(() => resolve({ url, close }), settleMs);
        };
        if (CONNECTED.test(said)) settle();
        // Another version may say it with other words: the address is checked anyway before it is used.
        else connecting ??= setTimeout(settle, connectMs);
      };
      program.stdout.on("data", listen);
      program.stderr.on("data", listen);
      program.once("error", (error: NodeJS.ErrnoException) => {
        stopWaiting();
        if (error.code === "ENOENT") resolve(undefined);
        else fail(error.message);
      });
      program.once("exit", (code) => {
        stopWaiting();
        // Later than the address, nobody is waiting for this anymore.
        fail(`it ended with ${code ?? "a signal"}`);
      });
    });
