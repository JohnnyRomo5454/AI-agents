/** The other side of `readInThread`: reads one document and ends. */
import { parentPort, workerData } from "node:worker_threads";
import { AppError, type SourceType } from "@ai-agents/contracts";
import type { ReadLimits, ReadResult } from "./blocks.ts";
import { readDocument } from "./index.ts";

export interface ThreadInput {
  type: SourceType;
  content: Uint8Array;
  limits: ReadLimits;
}

export type ThreadOutput = { result: ReadResult } | { problem: string };

const { type, content, limits } = workerData as ThreadInput;
let output: ThreadOutput;
try {
  output = { result: await readDocument(type, content, limits) };
} catch (error) {
  output = { problem: error instanceof AppError ? error.message : "The file could not be read" };
}
parentPort?.postMessage(output);
