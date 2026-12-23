import type { Chunk } from "@ai-agents/contracts";
import { detectLanguage } from "@ai-agents/core";
import type { Block, TableRow } from "./read/blocks.ts";

export type Piece = Pick<Chunk, "text" | "headingPath" | "locator">;

/** Enough for a complete idea, and small enough for its vector to be about one thing. */
const MAX_CHARS = 1000;
/** A table says something different in each row, so its pieces are smaller. */
const MAX_TABLE_CHARS = 600;

const WORDS = {
  en: { page: "page", pages: "pages", row: "row", rows: "rows", question: "question", part: "part" },
  es: { page: "página", pages: "páginas", row: "fila", rows: "filas", question: "pregunta", part: "parte" },
} as const;

interface Unit {
  text: string;
  /** Joined with the previous unit by this. */
  joint: "\n" | "\n\n" | " ";
  from?: number;
  to?: number;
}

/** Splits by the structure of the document: never in the middle of a row, and each question apart. */
export function toPieces(blocks: readonly Block[]): Piece[] {
  const words = WORDS[detectLanguage(sample(blocks))];
  const range = (from: number | undefined, to: number | undefined, one: string, several: string): string | undefined =>
    from === undefined || to === undefined ? undefined : from === to ? `${one} ${from}` : `${several} ${from}–${to}`;

  const pieces: Piece[] = [];
  const path: { level: number; text: string }[] = [];
  const headingPath = (): string => path.map(({ text }) => text).join(" > ");
  const add = (text: string, locator: string | undefined): void => {
    const heading = headingPath();
    pieces.push({ text, headingPath: heading, locator: locator ?? (heading === "" ? `${words.part} ${pieces.length + 1}` : heading) });
  };

  let section: Block[] = [];
  const closeSection = (): void => {
    for (const { text, from, to } of pack(section.flatMap(unitsOf), MAX_CHARS)) add(text, range(from, to, words.page, words.pages));
    section = [];
  };

  let questions = 0;
  blocks.forEach((block, index) => {
    switch (block.type) {
      case "heading": {
        closeSection();
        while ((path.at(-1)?.level ?? 0) >= block.level) path.pop();
        const next = blocks[index + 1];
        const isEmpty = next === undefined || (next.type === "heading" && next.level <= block.level);
        // "We do not work on Sundays", with nothing below: the title is all there is.
        if (isEmpty) add(block.text, range(block.page, block.page, words.page, words.pages));
        path.push({ level: block.level, text: block.text });
        return;
      }
      case "faq":
        closeSection();
        questions++;
        return add(`${block.question}\n${block.answer}`, `${words.question} ${questions}`);
      case "table": {
        // What introduces a table goes with it, and with each of its pieces.
        const intro = section.at(-1);
        const title = intro?.type === "text" && intro.text.length <= 200 ? intro.text : undefined;
        if (title !== undefined) section.pop();
        closeSection();
        for (const { text, from, to, first } of tablePieces(block)) {
          const locator = first.line === undefined ? range(from, to, words.page, words.pages) : range(from, to, words.row, words.rows);
          add(title === undefined ? text : `${title}\n${text}`, locator);
        }
        return;
      }
      case "text":
      case "list":
        section.push(block);
    }
  });
  closeSection();
  return pieces;
}

function sample(blocks: readonly Block[]): string {
  const texts = blocks.slice(0, 200).map((block) => {
    if (block.type === "table") return [...(block.header ?? []), ...block.rows.slice(0, 20).flatMap(({ cells }) => cells)].join(" ");
    if (block.type === "list") return block.items.join(" ");
    return block.type === "faq" ? `${block.question} ${block.answer}` : block.text;
  });
  return texts.join(" ").slice(0, 10_000);
}

const placed = (block: Block): { from?: number; to?: number } => (block.page === undefined ? {} : { from: block.page, to: block.page });

function unitsOf(block: Block): Unit[] {
  if (block.type === "list") return block.items.map((item) => ({ text: `- ${item}`, joint: "\n", ...placed(block) }));
  if (block.type !== "text") return [];
  return sentencesOf(block.text).map((text, index) => ({ text, joint: index === 0 ? "\n\n" : " ", ...placed(block) }));
}

/** A paragraph that fits stays whole. A long one is cut between sentences, and a sentence without end, between words. */
function sentencesOf(text: string): string[] {
  if (text.length <= MAX_CHARS) return [text];
  return text.split(/(?<=[.!?;:…])\s+|\n+/).flatMap((sentence) => {
    const parts: string[] = [];
    let rest = sentence;
    while (rest.length > MAX_CHARS) {
      const space = rest.lastIndexOf(" ", MAX_CHARS);
      const cut = space > MAX_CHARS / 2 ? space : MAX_CHARS;
      parts.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    return rest === "" ? parts : [...parts, rest];
  });
}

interface Packed {
  text: string;
  from?: number;
  to?: number;
}

function pack(units: readonly Unit[], max: number): Packed[] {
  const packed: Packed[] = [];
  /** "It includes:" explains the list below, also in its second piece. */
  let intro = "";
  for (const { text, joint, from, to } of units) {
    const last = packed.at(-1);
    const isItem = text.startsWith("- ");
    if (last !== undefined && last.text.length + joint.length + text.length <= max) {
      last.text += joint + text;
      if (to !== undefined) last.to = to;
    } else packed.push({ text: isItem && intro !== "" ? `${intro}\n${text}` : text, ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) });
    if (!isItem) intro = text.length <= 200 && text.endsWith(":") ? text : "";
  }
  return packed;
}

/** "Service: Deep cleaning | Price: $210": with its titles in it, a row cannot be read as the price of another. */
export function writeRow(header: readonly string[] | null, cells: readonly string[]): string {
  return cells.flatMap((cell, index) => (cell === "" ? [] : [(header?.[index] ?? "") === "" ? cell : `${header?.[index] ?? ""}: ${cell}`])).join(" | ");
}

function tablePieces({ header, rows }: Extract<Block, { type: "table" }>): (Packed & { first: TableRow })[] {
  const pieces: (Packed & { first: TableRow })[] = [];
  for (const row of rows) {
    const text = writeRow(header, row.cells);
    if (text === "") continue;
    const place = row.line ?? row.page;
    const last = pieces.at(-1);
    if (last !== undefined && last.text.length + text.length < MAX_TABLE_CHARS) {
      last.text += `\n${text}`;
      if (place !== undefined) last.to = place;
    } else pieces.push({ text, first: row, ...(place === undefined ? {} : { from: place, to: place }) });
  }
  return pieces;
}
