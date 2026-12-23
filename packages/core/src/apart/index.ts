/** Work on a file from anybody, done in its own process. Apart from the main entry: it is only for servers. */
import { fork } from "node:child_process";
import { abortError } from "../errors.ts";

export interface ApartLimits {
  timeoutMs: number;
  /** Memory that the work can take. */
  maxMemoryMb: number;
}

/** What went wrong, so the caller can say it in its own words. */
export type ApartFailure =
  | { reason: "failed"; message: string }
  | { reason: "crashed" }
  | { reason: "memory" }
  | { reason: "timeout" };

export type ApartResult<Output> = { ok: true; output: Output } | ({ ok: false } & ApartFailure);

export interface ApartRequest<Input> {
  input: Input;
  limits: ApartLimits;
}

export type ApartReply<Output> = { output: Output } | { problem: string };

/**
 * Runs `script`, which calls `serveApart`. Work that never ends, or that takes all the memory, is stopped here and
 * the server goes on. A thread is not enough: when one asks for a lot of memory at once, Node ends the whole process.
 */
export async function runApart<Input, Output>(script: string, input: Input, limits: ApartLimits, signal?: AbortSignal): Promise<ApartResult<Output>> {
  if (signal?.aborted) throw abortError(signal);
  const child = fork(script, {
    env: {},
    execArgv: [`--max-old-space-size=${limits.maxMemoryMb}`],
    serialization: "advanced",
    // Libraries warn about every small defect of a file.
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  const ended = Promise.withResolvers<ApartResult<Output>>();
  const closed = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    // It could not start, so it will not exit either.
    child.once("error", () => {
      if (child.pid === undefined) resolve();
    });
  });
  child.once("message", (reply: ApartReply<Output>) =>
    ended.resolve("problem" in reply ? { ok: false, reason: "failed", message: reply.problem } : { ok: true, output: reply.output }),
  );
  child.once("error", (error) => ended.reject(error));
  // Node aborts without memory, and the child kills itself when it uses too much outside of its heap.
  child.once("exit", (code, by) => ended.resolve({ ok: false, reason: by !== null || code === 134 ? "memory" : "crashed" }));

  const timer = setTimeout(() => ended.resolve({ ok: false, reason: "timeout" }), limits.timeoutMs);
  const onAbort = (): void => {
    if (signal !== undefined) ended.reject(abortError(signal));
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  const request: ApartRequest<Input> = { input, limits };
  // When it dies before reading this, "exit" says why.
  child.send(request, () => undefined);
  try {
    return await ended.promise;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    child.kill("SIGKILL");
    await closed;
  }
}
export * from "./serve.ts";
