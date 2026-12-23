import { AppError, type SourceType } from "@ai-agents/contracts";
import { unreadable, type Block, type ReadLimits, type ReadResult } from "./blocks.ts";
import { readDocx } from "./docx.ts";
import { readHtml } from "./html.ts";
import { readPdf } from "./pdf.ts";
import { decode, readCsv, readFaq, readMarkdown, readText } from "./plain.ts";

type Reader = (content: Uint8Array, limits: ReadLimits) => ReadResult | Promise<ReadResult>;

/** A new format is one line here. See docs/knowledge.md. */
const READERS: Record<SourceType, Reader> = {
  pdf: readPdf,
  docx: readDocx,
  html: (content) => readHtml(decode(content)),
  markdown: (content) => readMarkdown(decode(content)),
  text: (content) => readText(decode(content)),
  csv: (content) => readCsv(decode(content)),
  faq: (content) => readFaq(decode(content)),
};

export const sizeOf = (block: Block): number => {
  switch (block.type) {
    case "heading":
    case "text":
      return block.text.length;
    case "list":
      return block.items.reduce((total, item) => total + item.length, 0);
    case "faq":
      return block.question.length + block.answer.length;
    case "table":
      return block.rows.reduce((total, { cells }) => total + cells.reduce((sum, cell) => sum + cell.length, 0), 0);
  }
};

/** Never returns nothing: a document without content is an error that somebody has to see. */
export async function readDocument(type: SourceType, content: Uint8Array, limits: ReadLimits): Promise<ReadResult> {
  let result: ReadResult;
  try {
    result = await READERS[type](content, limits);
  } catch (error) {
    if (error instanceof AppError) throw error;
    // Whatever a library says about a broken file is of no use to the person who uploaded it.
    throw new AppError("invalid_input", "The file could not be read: it is damaged, or it is of another type", { cause: error });
  }
  const chars = result.blocks.reduce((total, block) => total + sizeOf(block), 0);
  if (chars === 0) throw unreadable(["The document has no text", ...result.warnings].join(". "));
  if (chars > limits.maxChars) throw unreadable(`The document has ${chars} characters, and the most is ${limits.maxChars}. Split it in several`);
  return result;
}
