/** Reads one document and ends. Started by `readApart`. */
import { AppError, type SourceType } from "@ai-agents/contracts";
import { serveApart } from "@ai-agents/core/apart";
import type { ReadLimits, ReadResult } from "./blocks.ts";
import { readDocument } from "./index.ts";

export interface ReaderInput {
  type: SourceType;
  content: Uint8Array;
  limits: ReadLimits;
}

serveApart<ReaderInput, ReadResult>(
  ({ type, content, limits }) => readDocument(type, content, limits),
  (error) => (error instanceof AppError ? error.message : "The file could not be read"),
);
