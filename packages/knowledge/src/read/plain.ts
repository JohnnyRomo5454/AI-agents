import { marked } from "marked";
import { z } from "zod";
import { tidy, tidyLines, toTable, unreadable, type Block, type ReadResult, type TableRow } from "./blocks.ts";
import { readHtml } from "./html.ts";

/** Many spreadsheets still save in the encoding of old Windows. */
export function decode(content: Uint8Array): string {
  if (content[0] === 0xff && content[1] === 0xfe) return new TextDecoder("utf-16le").decode(content);
  if (content[0] === 0xfe && content[1] === 0xff) return new TextDecoder("utf-16be").decode(content);
  // Other files, with the wrong name.
  if (content.includes(0)) throw unreadable("This is not a text file");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    return new TextDecoder("windows-1252").decode(content);
  }
}

/** As HTML, so everything that a page can hide is removed here too. */
export function readMarkdown(text: string): ReadResult {
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "");
  return readHtml(marked.parse(body, { async: false, gfm: true }));
}

const BULLET = /^\s*(?:[-*•‣◦–]|\d{1,3}[.)])\s+/;
const UNDERLINE = /^\s*(?:={3,}|-{3,})\s*$/;
const isShouted = (line: string): boolean => line.length <= 80 && /\p{Lu}{2}/u.test(line) && !/\p{Ll}/u.test(line) && !/\d/.test(line);

/** Paragraphs separated by empty lines, with the titles that people write by hand: underlined, or all in capitals. */
export function readText(text: string): ReadResult {
  const blocks: Block[] = [];
  let lines: string[] = [];
  const flush = (): void => {
    const items = lines.filter((line) => BULLET.test(line));
    if (items.length > 0 && items.length === lines.length) blocks.push({ type: "list", items: lines.map((line) => tidy(line.replace(BULLET, ""))) });
    else if (lines.length > 0) blocks.push({ type: "text", text: tidyLines(lines.join("\n")) });
    lines = [];
  };
  for (const line of text.split(/\r\n|[\n\r]/)) {
    const clean = tidy(line);
    if (UNDERLINE.test(line) && lines.length === 1) {
      blocks.push({ type: "heading", level: line.includes("=") ? 1 : 2, text: tidy(lines[0] ?? "") });
      lines = [];
    } else if (clean === "" || UNDERLINE.test(line)) flush();
    else if (lines.length === 0 && isShouted(clean)) blocks.push({ type: "heading", level: 2, text: clean });
    else {
      if (BULLET.test(line) && lines.length > 0 && !lines.some((other) => BULLET.test(other))) flush();
      lines.push(line);
    }
  }
  flush();
  return { blocks: blocks.filter((block) => block.type !== "text" || block.text !== ""), warnings: [] };
}

const DELIMITERS = [",", ";", "\t", "|"];

/** The one that splits the first lines in the same number of columns, and in more of them. */
function delimiterOf(text: string): string {
  const score = (delimiter: string): number => {
    const sizes = parseCsv(text.slice(0, 5000), delimiter).slice(0, 5).map(({ cells }) => cells.length);
    const [first = 1] = sizes;
    return first === 1 ? 0 : first + sizes.filter((size) => size === first).length * 100;
  };
  return DELIMITERS.reduce((best, one) => (score(one) > score(best) ? one : best));
}

/** Quotes, line breaks inside a cell and doubled quotes, as in RFC 4180. */
export function parseCsv(text: string, delimiter: string): TableRow[] {
  const rows: TableRow[] = [];
  let cells: string[] = [];
  let cell = "";
  let isQuoted = false;
  const endRow = (): void => {
    cells.push(cell);
    rows.push({ cells, line: rows.length + 1 });
    cells = [];
    cell = "";
  };
  for (let index = 0; index < text.length; index++) {
    const letter = text[index] ?? "";
    if (isQuoted) {
      if (letter !== '"') cell += letter;
      else if (text[index + 1] === '"') cell += text[++index];
      else isQuoted = false;
    } else if (letter === '"' && cell.trim() === "") {
      cell = "";
      isQuoted = true;
    } else if (letter === delimiter) {
      cells.push(cell);
      cell = "";
    } else if (letter === "\n" || letter === "\r") {
      if (letter === "\r" && text[index + 1] === "\n") index++;
      endRow();
    } else cell += letter;
  }
  if (cell !== "" || cells.length > 0) endRow();
  return rows;
}

export function readCsv(text: string): ReadResult {
  const plain = text.replace(/^\ufeff/, "");
  // Excel writes it to say which one it used.
  const declared = /^sep=(.)\r?\n/i.exec(plain);
  const body = declared === null ? plain : plain.slice(declared[0].length);
  const rows = parseCsv(body, declared?.[1] ?? delimiterOf(body));
  // A spreadsheet has titles in its first row. Without any number below, nothing else can tell.
  const [first] = rows;
  const looksLikeTitles = first !== undefined && first.cells.length > 1 && first.cells.every((cell) => tidy(cell) !== "" && !/\d/.test(cell));
  const table = toTable(rows, looksLikeTitles);
  return { blocks: table === undefined ? [] : [table], warnings: [] };
}

const faqSchema = z.array(z.object({ question: z.string().trim().min(1), answer: z.string().trim().min(1) })).min(1);
const QUESTION = /^\s*(?:q|p|question|pregunta)\s*\d*\s*[:.)]\s*(?=\S)/i;
const ANSWER = /^\s*(?:a|r|answer|respuesta)\s*\d*\s*[:.)]\s*/i;

/** `[{ "question": "...", "answer": "..." }]`, or lines that start with "Q:" and "A:" ("P:" and "R:" in Spanish). */
export function readFaq(text: string): ReadResult {
  const plain = text.replace(/^\ufeff/, "").trim();
  const pairs = plain.startsWith("[") ? fromJson(plain) : fromLines(plain);
  return { blocks: pairs.map(({ question, answer }) => ({ type: "faq", question: tidy(question), answer: tidyLines(answer) })), warnings: [] };
}

function fromJson(text: string): z.infer<typeof faqSchema> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw unreadable("The list of questions is not valid JSON");
  }
  const parsed = faqSchema.safeParse(data);
  if (!parsed.success) throw unreadable('Every item of the list needs a "question" and an "answer" with text');
  return parsed.data;
}

function fromLines(text: string): z.infer<typeof faqSchema> {
  const pairs: { question: string; answer: string[] | undefined }[] = [];
  for (const line of text.split(/\r\n|[\n\r]/)) {
    const last = pairs.at(-1);
    if (QUESTION.test(line)) pairs.push({ question: line.replace(QUESTION, ""), answer: undefined });
    else if (last === undefined) {
      if (line.trim() !== "") throw unreadable('The questions must start with "Q:" and the answers with "A:"');
    } else if (last.answer === undefined && ANSWER.test(line)) last.answer = [line.replace(ANSWER, "")];
    else if (last.answer === undefined) last.question += ` ${line}`;
    else last.answer.push(line);
  }
  return pairs.map(({ question, answer = [] }, index) => {
    const joined = answer.join("\n").trim();
    if (joined === "") throw unreadable(`Question ${index + 1} has no answer`);
    return { question, answer: joined };
  });
}
