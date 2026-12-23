import { fileURLToPath } from "node:url";
import { AppError, type DocumentPart } from "@ai-agents/contracts";
import { runApart } from "@ai-agents/core/apart";
import type { ReceiveLimits } from "../detect.ts";
import type { Page } from "./pages.ts";
import type { ReaderInput } from "./reader-process.ts";

export type { Page } from "./pages.ts";

const READER = fileURLToPath(new URL("./reader-process.ts", import.meta.url));

/** The pages of a file. A photo is a page without text. Fails with `invalid_input` when reading again gives the same. */
export async function readFile(parts: readonly DocumentPart[], limits: ReceiveLimits, signal?: AbortSignal): Promise<Page[]> {
  const [first] = parts;
  if (first === undefined) throw new AppError("invalid_input", "There is no file");
  if (first.mediaType !== "application/pdf") return parts.map(() => ({ text: "", kind: "scan", hasHiddenText: false }));
  const { maxPages, maxChars } = limits;
  const result = await runApart<ReaderInput, Page[]>(READER, { content: first.content, maxPages, maxChars }, limits, signal);
  if (result.ok) return result.output;
  if (result.reason === "failed") throw new AppError("invalid_input", result.message);
  throw new AppError("invalid_input", result.reason === "crashed" ? "The file could not be read" : "The PDF takes too long or too much memory to be read. Split it in several");
}
