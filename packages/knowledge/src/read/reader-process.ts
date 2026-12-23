/** The other side of `readApart`: reads one document and ends. */
import { Worker } from "node:worker_threads";
import { AppError, type SourceType } from "@ai-agents/contracts";
import type { ReadLimits, ReadResult } from "./blocks.ts";
import { readDocument } from "./index.ts";
import type { WatcherInput } from "./watcher.ts";

export interface ReaderInput {
  type: SourceType;
  content: Uint8Array;
  limits: ReadLimits;
}

export type ReaderOutput = { result: ReadResult } | { problem: string };

process.once("message", (input: ReaderInput) => void read(input));

async function read({ type, content, limits }: ReaderInput): Promise<void> {
  const workerData: WatcherInput = { maxBytes: process.memoryUsage.rss() + limits.maxMemoryMb * 1024 * 1024 * 2, timeoutMs: limits.timeoutMs };
  // In a thread, because reading does not leave time for anything else.
  new Worker(new URL("./watcher.ts", import.meta.url), { workerData, execArgv: [] }).unref();
  let output: ReaderOutput;
  try {
    output = { result: await readDocument(type, content, limits) };
  } catch (error) {
    output = { problem: error instanceof AppError ? error.message : "The file could not be read" };
  }
  process.send?.(output, () => process.exit());
}
