/** The other side of `runApart`: does one piece of work, and is ended by who asked for it. */
import { Worker } from "node:worker_threads";
import type { ApartReply, ApartRequest } from "./index.ts";
import type { WatcherInput } from "./watcher.ts";

/** `describe` gives the words for an error. Whatever it returns reaches the person who sent the file. */
export function serveApart<Input, Output>(work: (input: Input) => Promise<Output>, describe: (error: unknown) => string): void {
  // Whoever asked is gone: nobody will end this process.
  process.once("disconnect", () => process.exit());
  process.once("message", (request: ApartRequest<Input>) => void answer(request, work, describe));
}

async function answer<Input, Output>({ input, limits }: ApartRequest<Input>, work: (input: Input) => Promise<Output>, describe: (error: unknown) => string): Promise<void> {
  const workerData: WatcherInput = { maxBytes: process.memoryUsage.rss() + limits.maxMemoryMb * 1024 * 1024 * 2, timeoutMs: limits.timeoutMs };
  // In a thread, because the work does not leave time for anything else.
  new Worker(new URL("./watcher.ts", import.meta.url), { workerData, execArgv: [] }).unref();
  let reply: ApartReply<Output>;
  try {
    reply = { output: await work(input) };
  } catch (error) {
    reply = { problem: describe(error) };
  }
  // It does not leave by itself: the end of a process can be seen before its last message, and the answer is lost.
  process.send?.(reply);
}
