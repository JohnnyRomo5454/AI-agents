import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { abortError } from "@ai-agents/core";
import type { SourceType } from "@ai-agents/contracts";
import { unreadable, type ReadLimits, type ReadResult } from "./blocks.ts";
import type { ReaderInput, ReaderOutput } from "./reader-process.ts";

const READER = fileURLToPath(new URL("./reader-process.ts", import.meta.url));

/**
 * Reads a document in its own process. Files come from anybody: one that never ends, or that takes all the memory,
 * is stopped here and the server goes on. A thread is not enough: when one asks for a lot of memory at once, Node
 * ends the whole process.
 */
export async function readApart(type: SourceType, content: Uint8Array, limits: ReadLimits, signal?: AbortSignal): Promise<ReadResult> {
  if (signal?.aborted) throw abortError(signal);
  const reader = fork(READER, {
    env: {},
    execArgv: [`--max-old-space-size=${limits.maxMemoryMb}`],
    serialization: "advanced",
    // Libraries warn about every small defect of a file.
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  const ended = Promise.withResolvers<ReadResult>();
  const closed = new Promise<void>((resolve) => {
    reader.once("exit", () => resolve());
    // It could not start, so it will not exit either.
    reader.once("error", () => {
      if (reader.pid === undefined) resolve();
    });
  });
  reader.once("message", (output: ReaderOutput) => ("result" in output ? ended.resolve(output.result) : ended.reject(unreadable(output.problem))));
  reader.once("error", (error) => ended.reject(error));
  reader.once("exit", (code, by) =>
    // Node aborts without memory, and the reader kills itself when it uses too much outside of its heap.
    ended.reject(unreadable(by !== null || code === 134 ? "The document needs too much memory to be read. Split it in several" : "The file could not be read")),
  );

  const timer = setTimeout(() => ended.reject(unreadable(`The document took more than ${Math.round(limits.timeoutMs / 1000)} seconds to read. Split it in several`)), limits.timeoutMs);
  const onAbort = (): void => {
    if (signal !== undefined) ended.reject(abortError(signal));
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  const input: ReaderInput = { type, content, limits };
  // When it dies before reading this, "exit" says why.
  reader.send(input, () => undefined);
  try {
    return await ended.promise;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    reader.kill("SIGKILL");
    await closed;
  }
}
