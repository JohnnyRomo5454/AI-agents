import { fileURLToPath } from "node:url";
import { runApart, type ApartFailure } from "@ai-agents/core/apart";
import type { SourceType } from "@ai-agents/contracts";
import { unreadable, type ReadLimits, type ReadResult } from "./blocks.ts";
import type { ReaderInput } from "./reader-process.ts";

const READER = fileURLToPath(new URL("./reader-process.ts", import.meta.url));

function words(failure: ApartFailure, { timeoutMs }: ReadLimits): string {
  if (failure.reason === "failed") return failure.message;
  if (failure.reason === "memory") return "The document needs too much memory to be read. Split it in several";
  if (failure.reason === "timeout") return `The document took more than ${Math.round(timeoutMs / 1000)} seconds to read. Split it in several`;
  return "The file could not be read";
}

/** Reads a document in its own process: files come from anybody. */
export async function readApart(type: SourceType, content: Uint8Array, limits: ReadLimits, signal?: AbortSignal): Promise<ReadResult> {
  const result = await runApart<ReaderInput, ReadResult>(READER, { type, content, limits }, limits, signal);
  if (!result.ok) throw unreadable(words(result, limits));
  return result.output;
}
