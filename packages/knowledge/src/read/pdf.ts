import { extractTextItems, getDocumentProxy, inspectPages, type StructuredTextItem } from "unpdf";
import { tidy, toTable, unreadable, type Block, type ReadLimits, type ReadResult, type TableRow } from "./blocks.ts";

/** A PDF has no paragraphs, titles or tables: only pieces of text in a place. All of them are rebuilt from there. */

interface Segment {
  text: string;
  start: number;
  end: number;
}

interface Line {
  page: number;
  y: number;
  size: number;
  /** More than one when there is a wide gap: the cells of a table. */
  segments: Segment[];
}

/** A page with less than this has no text of its own. */
const MIN_CHARS = 10;
/** In letters: a space between words is always narrower. */
const CELL_GAP = 1.4;
const WORD_GAP = 0.15;
/** Two columns of a page of text are wider than the cells of a table. */
const MAX_CELL_CHARS = 35;

export async function readPdf(content: Uint8Array, { maxPages }: Pick<ReadLimits, "maxPages">): Promise<ReadResult> {
  const pdf = await getDocumentProxy(content, { verbosity: 0 }).catch((error: unknown) => {
    const isLocked = error instanceof Error && error.name === "PasswordException";
    throw unreadable(isLocked ? "The PDF has a password. Upload a copy without it" : "The file is damaged, or it is not a PDF");
  });
  if (pdf.numPages > maxPages) throw unreadable(`The PDF has ${pdf.numPages} pages, and the most is ${maxPages}. Split it in several`);

  const { pages } = await inspectPages(pdf);
  const isImage = pages.map(({ textLength, imageCount }) => textLength < MIN_CHARS && imageCount > 0);
  const withText = pages.filter(({ textLength }) => textLength >= MIN_CHARS).length;
  if (withText === 0) {
    throw unreadable(isImage.includes(true) ? "The PDF is a scan: its pages are images without text. Upload one with text" : "The PDF has no text");
  }
  const { items } = await extractTextItems(pdf);
  const warnings = [
    ...aboutPages(isImage, "without text that were left out: they are images"),
    // The text under the image of a scan is invisible on purpose. Without an image, somebody hid it.
    ...aboutPages(pages.map(({ invisibleTextLength, imageCoverage }) => invisibleTextLength > 0 && imageCoverage < 0.5), "with invisible text. Check what it says"),
  ];
  return { blocks: toBlocks(withoutRepeated(items.map(linesOf))), warnings };
}

function aboutPages(matches: readonly boolean[], what: string): string[] {
  const numbers = matches.flatMap((match, index) => (match ? [index + 1] : []));
  return numbers.length === 0 ? [] : [`Pages ${what}: ${numbers.join(", ")}`];
}

function linesOf(items: readonly StructuredTextItem[], index: number): Line[] {
  const lines: Line[] = [];
  let endsLine = true;
  for (const { str, x, y, width, fontSize, hasEOL } of items) {
    if (str.trim() === "") {
      endsLine ||= hasEOL;
      continue;
    }
    const size = fontSize || 1;
    const last = lines.at(-1);
    const previous = last?.segments.at(-1);
    const isSameLine = last !== undefined && previous !== undefined && Math.abs(last.y - y) < size * 0.5 && x >= previous.end - size;
    if (!isSameLine) {
      lines.push({ page: index + 1, y, size, segments: [{ text: str, start: x, end: x + width }] });
    } else {
      const gap = (x - previous.end) / size;
      if (gap > CELL_GAP) last.segments.push({ text: str, start: x, end: x + width });
      else {
        const isApart = gap > WORD_GAP && !/\s$/.test(previous.text) && !/^\s/.test(str);
        previous.text += isApart ? ` ${str}` : str;
        previous.end = x + width;
      }
      last.size = Math.max(last.size, size);
    }
    endsLine = hasEOL;
  }
  return joinCells(lines);
}

/**
 * Some programs write a table column by column. Read like that, no price would be next to its service, so short
 * pieces at the same height are put together. Long ones are two columns of text, and those are read one after the other.
 */
function joinCells(lines: readonly Line[]): Line[] {
  const rows: Line[] = [];
  for (const line of lines) {
    const row = rows.find((other) => Math.abs(other.y - line.y) < Math.min(other.size, line.size) * 0.4);
    if (row === undefined) rows.push({ ...line, segments: [...line.segments] });
    else row.segments.push(...line.segments);
  }
  const joined = rows.filter(({ segments }) => segments.length > 1);
  const cells = joined.flatMap(({ segments }) => segments);
  const isTable = joined.length >= 2 && cells.reduce((total, { text }) => total + text.length, 0) / cells.length <= MAX_CELL_CHARS;
  if (!isTable) return [...lines];
  for (const { segments } of rows) segments.sort((a, b) => a.start - b.start);
  return rows;
}

const textOf = ({ segments }: Line): string => segments.map(({ text }) => text).join(" ");

/** The name of the company and the number of the page, at the same height of every page, are not content. */
function withoutRepeated(pages: readonly Line[][]): Line[] {
  const seen = new Map<string, number>();
  const keyOf = (line: Line): string => `${Math.round(line.y / 4)} ${textOf(line).replace(/\d+/g, "#")}`;
  for (const lines of pages) for (const key of new Set(lines.map(keyOf))) seen.set(key, (seen.get(key) ?? 0) + 1);
  const limit = Math.max(2, pages.length * 0.6);
  return pages.flatMap((lines) => {
    const heights = lines.map(({ y }) => y);
    const [top, bottom] = [Math.max(...heights), Math.min(...heights)];
    const isAtTheEdge = ({ y, size }: Line): boolean => y > top - size * 2.5 || y < bottom + size * 2.5;
    // The titles of a table are also repeated, and its rows need them.
    const isTableTitle = ({ segments }: Line, index: number): boolean => segments.length > 1 && lines[index + 1]?.segments.length === segments.length;
    return lines.filter((line, index) => !((seen.get(keyOf(line)) ?? 0) >= limit && isAtTheEdge(line) && !isTableTitle(line, index)));
  });
}

/** The size of most of the text. */
function bodySize(lines: readonly Line[]): number {
  const chars = new Map<number, number>();
  for (const line of lines) {
    const size = Math.round(line.size * 2) / 2;
    chars.set(size, (chars.get(size) ?? 0) + textOf(line).length);
  }
  return [...chars].reduce((best, one) => (one[1] > best[1] ? one : best), [0, -1])[0];
}

const BULLET = /^\s*(?:[•●▪‣◦–-]|\d{1,2}[.)])\s+/;

function toBlocks(lines: readonly Line[]): Block[] {
  const body = bodySize(lines);
  const isTitle = (line: Line): boolean => line.segments.length === 1 && line.size >= body * 1.15 && textOf(line).length <= 150;
  const sizes = [...new Set(lines.filter(isTitle).map(({ size }) => Math.round(size)))].sort((a, b) => b - a);
  const blocks: Block[] = [];

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line === undefined) break;
    const { page } = line;
    if (line.segments.length > 1) {
      const rows = tableFrom(lines, index);
      const table = toTable(rows.rows);
      const last = blocks.at(-1);
      // It goes on in the next page, maybe with its titles again.
      if (table !== undefined && last?.type === "table" && last.rows[0]?.cells.length === table.rows[0]?.cells.length) {
        const isRepeated = table.header !== null && last.header?.join() === table.header.join();
        last.rows.push(...(table.header === null || isRepeated ? [] : [{ cells: table.header, page }]), ...table.rows);
      } else if (table !== undefined) blocks.push({ ...table, page });
      index += rows.lines - 1;
      continue;
    }
    const text = tidy(textOf(line));
    const before = lines[index - 1];
    const isClose = before !== undefined && before.page === page && before.segments.length === 1 && Math.abs(before.size - line.size) < 0.6 && before.y > line.y && before.y - line.y < line.size * 1.7;
    const last = blocks.at(-1);
    if (isTitle(line)) {
      if (isClose && last?.type === "heading") last.text = join(last.text, text);
      else blocks.push({ type: "heading", level: sizes.indexOf(Math.round(line.size)) + 1, text, page });
    } else if (BULLET.test(text)) {
      const item = text.replace(BULLET, "");
      if (last?.type === "list" && last.page === page) last.items.push(item);
      else blocks.push({ type: "list", items: [item], page });
    } else if (isClose && last?.type === "text") last.text = join(last.text, text);
    else if (isClose && last?.type === "list") last.items.push(join(last.items.pop() ?? "", text));
    else blocks.push({ type: "text", text, page });
  }
  return blocks;
}

/** A word cut at the end of a line is one word again. */
const join = (before: string, next: string): string => (/\p{L}-$/u.test(before) && /^\p{Ll}/u.test(next) ? before.slice(0, -1) + next : `${before} ${next}`);

/** The rows from here on, and how many lines they take. */
function tableFrom(lines: readonly Line[], from: number): { rows: TableRow[]; lines: number } {
  const first = lines[from];
  if (first === undefined) return { rows: [], lines: 1 };
  const widest: Segment[] = [...first.segments];
  const rows: TableRow[] = [];
  let count = 0;
  let previous: Line | undefined;
  for (const line of lines.slice(from)) {
    const { page, segments, size } = line;
    if (page !== first.page) break;
    const distance = previous === undefined ? 0 : previous.y - line.y;
    if (distance < 0 || distance > size * 4) break;
    const columns = segments.map((segment) => columnOf(segment, widest));
    if (segments.length === 1) {
      // The rest of a cell that did not fit in its line. Anything else is not part of the table.
      const row = rows.at(-1);
      const [column = 0] = columns;
      const isRest = row !== undefined && distance < size * 1.35 && Math.abs((segments[0]?.start ?? 0) - (widest[column]?.start ?? 0)) < size;
      if (!isRest) break;
      row.cells[column] = join(row.cells[column] ?? "", segments[0]?.text ?? "").trim();
    } else {
      const isWhole = segments.length >= widest.length;
      if (segments.length > widest.length) {
        if (rows.length > 0) break;
        widest.splice(0, widest.length, ...segments);
      }
      const cells = widest.map(() => "");
      segments.forEach(({ text }, index) => {
        const column = isWhole ? index : (columns[index] ?? index);
        cells[column] = `${cells[column] ?? ""} ${text}`.trim();
      });
      rows.push({ cells, page });
      if (isWhole) segments.forEach((segment, index) => grow(widest[index], segment));
    }
    previous = line;
    count++;
  }
  return { rows, lines: Math.max(1, count) };
}

function grow(column: Segment | undefined, { start, end }: Segment): void {
  if (column === undefined) return;
  column.start = Math.min(column.start, start);
  column.end = Math.max(column.end, end);
}

/** Text goes under the start of its title and numbers under the end: the nearest of both. */
function columnOf({ start, end }: Segment, columns: readonly Segment[]): number {
  const distances = columns.map((column) => Math.min(Math.abs(column.start - start), Math.abs(column.end - end)));
  return distances.indexOf(Math.min(...distances));
}
