/** Reads the pages of one PDF and ends. Started by `readFile`. */
import { AppError } from "@ai-agents/contracts";
import { serveApart } from "@ai-agents/core/apart";
import type { Page } from "./pages.ts";
import { readPdfPages } from "./pdf.ts";

export interface ReaderInput {
  content: Uint8Array;
  maxPages: number;
  maxChars: number;
}

serveApart<ReaderInput, Page[]>(
  ({ content, ...limits }) => readPdfPages(content, limits),
  (error) => (error instanceof AppError ? error.message : "The file could not be read"),
);
