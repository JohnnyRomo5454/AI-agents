import { Worker } from "node:worker_threads";
import { abortError } from "@ai-agents/core";
import type { SourceType } from "@ai-agents/contracts";
import { unreadable, type ReadLimits, type ReadResult } from "./blocks.ts";
import type { ThreadInput, ThreadOutput } from "./thread.ts";

const WATCH_MS = 50;

/**
 * Reads a document in its own thread. Files come from anybody: one that never ends, or that takes all the memory,
 * is stopped here and the process goes on.
 */
export async function readInThread(type: SourceType, content: Uint8Array, limits: ReadLimits, signal?: AbortSignal): Promise<ReadResult> {
  if (signal?.aborted) throw abortError(signal);
  const input: ThreadInput = { type, content, limits };
  const thread = new Worker(new URL("./thread.ts", import.meta.url), {
    workerData: input,
    env: {},
    execArgv: [],
    // Libraries warn about every small defect of a file.
    stdout: true,
    stderr: true,
    resourceLimits: { maxOldGenerationSizeMb: limits.maxMemoryMb },
  });
  const ended = Promise.withResolvers<ReadResult>();
  const tooBig = unreadable("The document needs too much memory to be read. Split it in several");
  thread.once("message", (output: ThreadOutput) => ("result" in output ? ended.resolve(output.result) : ended.reject(unreadable(output.problem))));
  thread.once("error", (error: NodeJS.ErrnoException) => ended.reject(error.code === "ERR_WORKER_OUT_OF_MEMORY" ? tooBig : unreadable("The file could not be read")));
  thread.once("exit", () => ended.reject(unreadable("The file could not be read")));

  const timer = setTimeout(() => ended.reject(unreadable(`The document took more than ${Math.round(limits.timeoutMs / 1000)} seconds to read. Split it in several`)), limits.timeoutMs);
  // The limit of the thread does not count what is outside of its heap, and that is where files are opened.
  const before = process.memoryUsage.rss();
  const watch = setInterval(() => {
    if (process.memoryUsage.rss() - before > limits.maxMemoryMb * 1024 * 1024 * 2) ended.reject(tooBig);
  }, WATCH_MS);
  const onAbort = (): void => {
    if (signal !== undefined) ended.reject(abortError(signal));
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await ended.promise;
  } finally {
    clearTimeout(timer);
    clearInterval(watch);
    signal?.removeEventListener("abort", onAbort);
    await thread.terminate();
  }
}
