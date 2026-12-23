/*
 * The model of the demo: it reads the text of a page by rules, so the whole process can be shown without a key.
 * It cannot see: for the pictures of the test documents it reads the text that travels inside the file. Nothing
 * of this says how well a real model reads.
 */
import type { ModelRequest } from "@ai-agents/contracts";
import { contains, CLASSIFY, EXTRACT, flat, type DocumentType, type Extraction, type FieldSpec, type ListSpec } from "@ai-agents/documents";
import { MockModel } from "@ai-agents/models";

interface PageText {
  number: number;
  lines: string[];
}

/** What a person would read in a test picture. See testset/png.ts and testset/pdf.ts. */
function seenIn(mediaType: string, content: Buffer): string[] {
  if (mediaType === "application/pdf") {
    const found = /^%READING ([A-Za-z0-9+/=]+)$/m.exec(content.toString("latin1"));
    return found === null ? [] : (JSON.parse(Buffer.from(found[1] ?? "", "base64").toString("utf8")) as string[]);
  }
  const found = /tEXtreading\0([A-Za-z0-9+/=]+)/.exec(content.toString("latin1"));
  // The pattern can take the first bytes of the checksum: whole groups of four are the text.
  return found === null ? [] : [Buffer.from((found[1] ?? "").slice(0, Math.floor((found[1] ?? "").length / 4) * 4), "base64").toString("utf8")];
}

function pagesOf(request: ModelRequest): PageText[] {
  const parts = request.messages.flatMap((message) => (message.role === "user" ? message.parts : []));
  const files = parts.flatMap((part) => (part.type === "file" ? seenIn(part.mediaType, Buffer.from(part.base64, "base64")) : []));
  if (files.length > 0) return files.map((text, index) => ({ number: index + 1, lines: text.split("\n") }));
  const text = parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
  return text.split(/^--- Page (\d+) ---$/m).flatMap((piece, index, all) => (index % 2 === 1 ? [{ number: Number(piece), lines: (all[index + 1] ?? "").split("\n").filter((line) => line.trim() !== "") }] : []));
}

const cellsOf = (line: string): string[] => line.trim().split(/\s{2,}/);

const TITLES: Record<string, string[]> = {
  invoice: ["invoice", "tax invoice", "factura"],
  "credit-note": ["credit note", "nota de crédito"],
  "purchase-order": ["purchase order", "orden de compra"],
  "intake-form": ["service request form", "solicitud de servicio"],
  "service-contract": ["service agreement", "contrato de servicios"],
};

function classify(request: ModelRequest): unknown {
  const documents: { type: string; from: number; to: number; title: string }[] = [];
  const total = Number(/The file has (\d+) pages/.exec(request.system)?.[1] ?? 0);
  for (const { number, lines } of pagesOf(request)) {
    const head = lines.slice(0, 3).map(flat);
    const type = Object.entries(TITLES).find(([, titles]) => titles.some((title) => head.includes(flat(title))))?.[0];
    // The number tells a second page from a second document.
    const title = `${type} ${lines.find((line) => /(?:\bNo|#|number)\b.*:/i.test(line)) ?? ""}`;
    const last = documents.at(-1);
    if (last !== undefined && (type === undefined || title === last.title || !lines.some((line) => /:/.test(line)))) last.to = number;
    else documents.push({ type: type ?? "unknown", from: number, to: number, title });
  }
  const found = documents.map(({ type, from, to }) => ({ type, from, to }));
  // Pictures that it cannot see: one document that it does not know.
  return { documents: found.length === 0 ? [{ type: "unknown", from: 1, to: Math.max(1, total) }] : found };
}

type Found = Extraction["fields"][number];

const MONEY = /(?:[€£$]\s?)?-?\d[\d.,]*(?:\s?(?:€|[A-Z]{3}))?/g;

function valueIn(spec: FieldSpec, line: string): string | undefined {
  if (spec.kind === "checkbox") return /\[[x ]?\]/i.exec(line)?.[0];
  if (spec.kind === "yesNo") return line.trim();
  const cells = cellsOf(line);
  const at = cells.findIndex((cell) => (spec.labels ?? []).some((label) => contains(cell, label)));
  if (at === -1) return undefined;
  const cell = cells[at] ?? "";
  const after = cell.includes(":") ? cell.slice(cell.indexOf(":") + 1).trim() : "";
  const value = after !== "" ? after : (cells[at + 1] ?? "");
  if (spec.kind === "money") return value.match(MONEY)?.[0]?.replace(/\s?[A-Z]{3}$/, "");
  if (spec.kind === "number") return value.match(/\d+/)?.[0];
  if (spec.kind === "currency") return /[A-Z]{3}|[€£$]/.exec(value)?.[0];
  return value === "" ? undefined : value;
}

/** A line is about a field when it names it, and not something longer that means another thing. */
function isAbout(line: string, { labels = [], notLabels = [] }: FieldSpec): boolean {
  let rest = flat(line);
  for (const other of notLabels) rest = rest.replaceAll(flat(other), " | ");
  return labels.some((label) => contains(rest, label));
}

function fieldIn(name: string, spec: FieldSpec, pages: readonly PageText[]): Found[] {
  const candidates = pages.flatMap(({ number, lines }) => lines.flatMap((line) => (isAbout(line, spec) ? [{ number, line }] : [])));
  // "Currency: EUR" says it better than a line that only has the word "total".
  const ordered = spec.kind === "currency" ? [...candidates].sort((a, b) => Number(a.line.includes("otal")) - Number(b.line.includes("otal"))) : candidates;
  for (const { number, line } of ordered) {
    const text = valueIn(spec, line);
    if (text !== undefined) return [{ name, text, page: number, quote: line.trim() }];
  }
  return [];
}

function rowsIn(name: string, list: ListSpec, pages: readonly PageText[]): Found[] {
  const found: Found[] = [];
  let row = 0;
  for (const { number, lines } of pages) {
    let columns: (string | undefined)[] = [];
    for (const line of lines) {
      const cells = cellsOf(line);
      const titles = cells.map((cell) => Object.entries(list.columns).find(([, { header }]) => header.some((word) => flat(word) === flat(cell)))?.[0]);
      if (titles.filter(Boolean).length >= 2) {
        columns = titles;
        continue;
      }
      if (columns.length === 0) continue;
      // The first line that is not a row ends the table.
      if (cells.length !== columns.length) {
        columns = [];
        continue;
      }
      for (const [index, column] of columns.entries()) {
        if (column !== undefined) found.push({ name: `${name}.${row}.${column}`, text: cells[index] ?? "", page: number, quote: line.trim() });
      }
      row += 1;
    }
  }
  return found;
}

export function readFields(definition: DocumentType, request: ModelRequest): Extraction {
  const [, from = "1", to = "1"] = /Read only pages (\d+) to (\d+)/.exec(request.system) ?? [];
  const pages = pagesOf(request).filter(({ number }) => number >= Number(from) && number <= Number(to));
  return { fields: Object.entries(definition.fields).flatMap(([name, spec]) => (spec.kind === "list" ? rowsIn(name, spec, pages) : fieldIn(name, spec, pages))) };
}

/** `change` turns the right reading into a wrong one, to prove that the checks see it. */
export function mockReader(definitions: readonly DocumentType[], change: (reading: Extraction) => Extraction = (reading) => reading): MockModel {
  return MockModel.rules({
    intents: [],
    structured: {
      [CLASSIFY]: classify,
      [EXTRACT]: (request) => {
        const type = /^Type: ([a-z-]+)\./m.exec(request.system)?.[1];
        const definition = definitions.find((one) => one.type === type);
        return definition === undefined ? { fields: [] } : change(readFields(definition, request));
      },
    },
  });
}
