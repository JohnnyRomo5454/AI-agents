/* Where approved documents go: files in CSV and JSON. Each one is written by its key, so repeating it is harmless. */
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AppError, type DocumentSink, type ProcessedDocument } from "@ai-agents/contracts";
import type { DocumentType } from "./definition.ts";

/** A spreadsheet runs a cell that begins like this, and these texts were written by somebody else. */
const FORMULA = /^\s*[=+\-@]|^[\t\r]/;

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  // A number cannot be a formula, and a credit note has negative ones.
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const safe = FORMULA.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** The names of the fields in the order of their definition: a database gives them back in any order. */
function inOrder({ type, fields }: ProcessedDocument, definitions: readonly DocumentType[]): [string, ProcessedDocument["fields"][string]][] {
  const definition = definitions.find((one) => one.type === type);
  const order = Object.entries(definition?.fields ?? {}).flatMap(([name, spec]) => (spec.kind === "list" ? Object.keys(spec.columns).map((column) => `${name}.*.${column}`) : [name]));
  const place = ([name]: [string, unknown]): number => {
    const at = order.indexOf(name.replace(/\.\d+\./, ".*."));
    return at === -1 ? order.length : at;
  };
  return Object.entries(fields).sort((a, b) => place(a) - place(b) || a[0].localeCompare(b[0]));
}

/** One row for each line of a list, with the rest of the document repeated, as a spreadsheet wants it. */
export function toRows(documents: readonly ProcessedDocument[], definitions: readonly DocumentType[] = []): { columns: string[]; rows: Record<string, unknown>[] } {
  const columns = new Set<string>();
  const rows = documents.flatMap((document) => {
    const single: Record<string, unknown> = { document: document.id, file: document.fileName, type: document.type, status: document.status };
    const lines = new Map<number, Record<string, unknown>>();
    for (const [name, { value }] of inOrder(document, definitions)) {
      const [list = name, row, column] = name.split(".");
      if (row === undefined || column === undefined) single[name] = value;
      else lines.set(Number(row), { ...lines.get(Number(row)), [`${list}.${column}`]: value });
    }
    Object.assign(single, document.derived);
    const own = [...lines].sort(([a], [b]) => a - b).map(([, line]) => ({ ...single, ...line }));
    for (const row of own.length === 0 ? [single] : own) for (const column of Object.keys(row)) columns.add(column);
    return own.length === 0 ? [single] : own;
  });
  return { columns: [...columns], rows };
}

export function toCsv(documents: readonly ProcessedDocument[], definitions: readonly DocumentType[] = []): string {
  const { columns, rows } = toRows(documents, definitions);
  return [columns.map(cell).join(","), ...rows.map((row) => columns.map((column) => cell(row[column])).join(","))].join("\r\n") + "\r\n";
}

/** A document as another system wants it: the values alone, without where each one was read. */
export function toPlain(document: ProcessedDocument, definitions: readonly DocumentType[] = []): Record<string, unknown> {
  const { id, fileName, type, status, derived, decision, createdAt } = document;
  const values = Object.fromEntries(inOrder(document, definitions).map(([name, { value }]) => [name, value]));
  return { id, fileName, type, status, createdAt, values, ...(derived === undefined ? {} : { derived }), approvedBy: decision?.by ?? "rules" };
}

export function toJson(documents: readonly ProcessedDocument[], definitions: readonly DocumentType[] = []): string {
  return `${JSON.stringify(documents.map((document) => toPlain(document, definitions)), null, 2)}\n`;
}

/** A part of the key, as a name that stays inside its folder. */
const safeName = (name: string): string => {
  const safe = name.replace(/[^A-Za-z0-9._-]/g, "_");
  if (/^\.*$/.test(safe)) throw new AppError("invalid_input", "That is not a name for a file");
  return safe;
};

/** Writes `<folder>/<business>/<document>.csv` or `.json`. The whole file or nothing. */
export function fileSink(folder: string, format: "csv" | "json", definitions: readonly DocumentType[] = []): DocumentSink {
  let writes = 0;
  return {
    name: format,
    export: async (document, idempotencyKey) => {
      const segments = idempotencyKey.split("/").map(safeName);
      const file = `${segments.pop() ?? ""}.${format}`;
      const directory = join(folder, ...segments);
      const path = join(directory, file);
      // Its own half-written file, so two sends of one document at the same time do not take it from each other.
      const part = `${path}.${process.pid}.${++writes}.part`;
      try {
        await mkdir(directory, { recursive: true });
        await writeFile(part, format === "csv" ? toCsv([document], definitions) : toJson([document], definitions), "utf8");
        await rename(part, path);
      } catch (cause) {
        // With a full disk, each try would leave one more half file.
        await rm(part, { force: true }).catch(() => undefined);
        throw new AppError("unavailable", "The file could not be written", { cause });
      }
      return { externalId: [...segments, file].join("/") };
    },
  };
}
