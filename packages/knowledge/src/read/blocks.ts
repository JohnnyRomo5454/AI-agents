import { AppError } from "@ai-agents/contracts";

/** What every reader gives: the content in order, with its structure and where each thing was. */
export type Block = { page?: number } & (
  | { type: "heading"; level: number; text: string }
  | { type: "text"; text: string }
  | { type: "list"; items: string[] }
  | { type: "table"; header: string[] | null; rows: TableRow[] }
  | { type: "faq"; question: string; answer: string }
);

export interface TableRow {
  cells: string[];
  page?: number;
  /** As a spreadsheet counts them. Only in files that are a table. */
  line?: number;
}

export interface ReadResult {
  blocks: Block[];
  /** What was left out, for the person who uploaded it. */
  warnings: string[];
}

export interface ReadLimits {
  maxBytes: number;
  maxPages: number;
  /** Of the text, once read. A small file can hold a huge one. */
  maxChars: number;
  timeoutMs: number;
  /** Memory that reading one document can take. */
  maxMemoryMb: number;
}

export const DEFAULT_LIMITS: ReadLimits = { maxBytes: 20_000_000, maxPages: 500, maxChars: 2_000_000, timeoutMs: 60_000, maxMemoryMb: 512 };

/** The file has a problem, and trying again gives the same. The message is for the person who uploaded it. */
export const unreadable = (message: string): AppError => new AppError("invalid_input", message);

/** Characters that nobody sees are removed: they split words, and they can carry orders for the model. */
export function tidy(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\ufb00-\ufb06]/g, (ligature) => ligature.normalize("NFKC"))
    .replace(/[\p{Cf}\p{Co}\p{Cn}]/gu, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
}

/** Its own lines are kept. */
export const tidyLines = (text: string): string =>
  text
    .split(/\r\n|[\n\r\u2028\u2029]/)
    .map(tidy)
    .filter((line) => line !== "")
    .join("\n");

const HAS_NUMBER = /\d/;

/**
 * Some tables have no titles: "Monday | 9 to 5". Taking the first row as titles would hide its data, so it counts
 * as titles only when it has no numbers and the rest do, or when the file says it.
 */
export function toTable(rows: readonly TableRow[], hasHeader?: boolean): Extract<Block, { type: "table" }> | undefined {
  const filled = rows.map((row) => ({ ...row, cells: row.cells.map(tidy) })).filter(({ cells }) => cells.some((cell) => cell !== ""));
  const [first, ...rest] = filled;
  if (first === undefined) return undefined;
  const isHeader =
    rest.length > 0 &&
    (hasHeader ?? (first.cells.length > 1 && first.cells.every((cell) => cell !== "" && !HAS_NUMBER.test(cell)) && rest.some(({ cells }) => cells.some((cell) => HAS_NUMBER.test(cell)))));
  return isHeader ? { type: "table", header: first.cells, rows: rest } : { type: "table", header: null, rows: filled };
}
