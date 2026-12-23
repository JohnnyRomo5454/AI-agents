import { AppError } from "@ai-agents/contracts";
import { extractTextItems, getDocumentProxy, inspectPages, type StructuredTextItem } from "unpdf";
import type { Page } from "./pages.ts";

/** A page with less than this has no text of its own. */
const MIN_CHARS = 10;

const unreadable = (message: string): AppError => new AppError("invalid_input", message);

/** Pieces in the same line are joined, with more space when they are far apart, as the columns of a table are. */
function textOf(items: readonly StructuredTextItem[]): string {
  let text = "";
  let previous: StructuredTextItem | undefined;
  for (const item of items) {
    if (item.str.trim() === "") continue;
    if (previous !== undefined) {
      const size = item.fontSize || 1;
      const isSameLine = Math.abs(item.y - previous.y) < size * 0.5;
      const gap = (item.x - (previous.x + previous.width)) / size;
      text += !isSameLine ? "\n" : gap > 1.4 ? "   " : gap > 0.15 ? " " : "";
    }
    text += item.str;
    previous = item;
  }
  // Characters that nobody sees can split a word, or carry orders.
  return text.normalize("NFC").replace(/[\p{Cf}\p{Co}]/gu, "");
}

export async function readPdfPages(content: Uint8Array, limits: { maxPages: number; maxChars: number }): Promise<Page[]> {
  const pdf = await getDocumentProxy(content, { verbosity: 0 }).catch((error: unknown) => {
    const isLocked = error instanceof Error && error.name === "PasswordException";
    throw unreadable(isLocked ? "The PDF has a password. Send a copy without it" : "The file is damaged, or it is not a PDF");
  });
  if (pdf.numPages > limits.maxPages) throw unreadable(`The PDF has ${pdf.numPages} pages, and the most is ${limits.maxPages}. Split it in several`);
  const { pages: seen } = await inspectPages(pdf);
  const { items } = await extractTextItems(pdf);
  const pages = seen.map(({ textLength, imageCount, invisibleTextLength, imageCoverage }, index): Page => {
    const text = textOf(items[index] ?? []);
    const isPicture = imageCount > 0 && imageCoverage >= 0.5;
    if (textLength < MIN_CHARS && imageCount > 0) return { text: "", kind: "scan", hasHiddenText: false };
    return { text, kind: isPicture && invisibleTextLength > 0 ? "ocr" : "text", hasHiddenText: invisibleTextLength > 0 && !isPicture };
  });
  if (pages.every(({ text, kind }) => kind === "text" && text === "")) throw unreadable("The PDF has no text and no pictures");
  if (pages.reduce((total, { text }) => total + text.length, 0) > limits.maxChars) throw unreadable("The document has too much text. Split it in several");
  return pages;
}
