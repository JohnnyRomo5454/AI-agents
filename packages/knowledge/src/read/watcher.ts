/** Ends the process of a reader that takes too much memory, or that stayed alone because the server is gone. */
import { workerData } from "node:worker_threads";

export interface WatcherInput {
  maxBytes: number;
  timeoutMs: number;
}

const WATCH_MS = 50;
/** The server stops it first, and says why. */
const EXTRA_MS = 5000;

const { maxBytes, timeoutMs } = workerData as WatcherInput;
const kill = (): void => {
  process.kill(process.pid, "SIGKILL");
};
// The limit of Node does not count what is outside of its heap, and that is where files are opened.
setInterval(() => {
  if (process.memoryUsage.rss() > maxBytes) kill();
}, WATCH_MS);
setTimeout(kill, timeoutMs + EXTRA_MS);
