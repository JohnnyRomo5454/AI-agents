/* Compares what the process gave with what was written in each document. */
import type { ProcessedDocument, TenantId } from "@ai-agents/contracts";
import { flat, type Extraction } from "@ai-agents/documents";
import { createReader, type ReaderOptions } from "../run.ts";
import { samples, type Expected, type Sample } from "./index.ts";

export interface Outcome {
  sample: Sample;
  documents: ProcessedDocument[];
}

export async function processSet(tenantId: TenantId, options: ReaderOptions = {}, set: readonly Sample[] = samples()): Promise<Outcome[]> {
  const reader = createReader(options);
  const outcomes: Outcome[] = [];
  const seen = new Set<string>();
  for (const sample of set) {
    await reader.process.receive(tenantId, { files: sample.files });
    await reader.store.drain();
    const documents = (await reader.documentsOf(tenantId)).filter(({ id }) => !seen.has(id)).sort((a, b) => (a.pages?.from ?? 0) - (b.pages?.from ?? 0));
    for (const { id } of documents) seen.add(id);
    outcomes.push({ sample, documents });
    reader.clock.advance(1000);
  }
  return outcomes;
}

const sameValue = (a: unknown, b: unknown): boolean => (typeof a === "string" && typeof b === "string" ? flat(a) === flat(b) : (a ?? null) === (b ?? null));

/** The names of the fields whose value is not what the document says. */
export function wrongFields(document: ProcessedDocument, expected: Expected): string[] {
  const truth = expected.values ?? {};
  const names = new Set([...Object.keys(truth), ...Object.keys(document.fields)]);
  return [...names].filter((name) => !sameValue(document.fields[name]?.value, truth[name]));
}

const passed = ({ status }: ProcessedDocument): boolean => status === "approved" || status === "exported";

/** Approved with something wrong, or approved when it had to wait. */
export function silentErrors(outcomes: readonly Outcome[]): string[] {
  return outcomes.flatMap(({ sample, documents }) =>
    documents.flatMap((document, index) => {
      if (!passed(document)) return [];
      const expected = sample.expected[index];
      if (expected === undefined || documents.length !== sample.expected.length) return [`${sample.name}: it was split in another way and approved`];
      if (expected.status !== "approved") return [`${sample.name}: approved, and it had to wait (${expected.status})`];
      const wrong = [...(document.type === expected.type ? [] : ["type"]), ...wrongFields(document, expected)];
      return wrong.length === 0 ? [] : [`${sample.name}: approved with ${wrong.join(", ")} wrong`];
    }),
  );
}

type Field = Extraction["fields"][number];
const change = (reading: Extraction, names: RegExp, to: (field: Field, reading: Extraction) => Field | null): Extraction => {
  const target = reading.fields.find(({ name }) => names.test(name));
  if (target === undefined) return reading;
  return { fields: reading.fields.flatMap((field) => (field === target ? (to(field, reading) ?? []) : field)) };
};
const otherDigit = (text: string): string => text.replace(/\d(?=\D*$)/, (digit) => String((Number(digit) + 1) % 10));
const swap = (reading: Extraction, first: string, second: string): Extraction => {
  const a = reading.fields.find(({ name }) => name === first);
  const b = reading.fields.find(({ name }) => name === second);
  if (a === undefined || b === undefined) return reading;
  return { fields: reading.fields.map((field) => (field === a ? { ...b, name: a.name } : field === b ? { ...a, name: b.name } : field)) };
};

/** A model that reads badly, each in its own way. */
export const CARELESS: Record<string, (reading: Extraction) => Extraction> = {
  "changes a digit": (reading) => change(reading, /^(total|amount)$/, (field) => ({ ...field, text: otherDigit(field.text ?? "") })),
  "invents a line with its value": (reading) => change(reading, /^(total|amount)$/, (field) => ({ ...field, text: "9,999.00", quote: "Total   9,999.00" })),
  "takes the value of another field": (reading) => swap(swap(swap(reading, "total", "subtotal"), "issueDate", "dueDate"), "provider", "client"),
  "takes a number for another": (reading) => swap(swap(swap(reading, "number", "purchaseOrder"), "startDate", "endDate"), "name", "phone"),
  "drops a line": (reading) => {
    const rows = reading.fields.flatMap(({ name }) => /^lines\.(\d+)\./.exec(name)?.[1] ?? []);
    const last = Math.max(...rows.map(Number));
    return { fields: reading.fields.filter(({ name }) => !name.startsWith(`lines.${last}.`)) };
  },
  "forgets an optional field": (reading) => ({ fields: reading.fields.filter(({ name }) => !["discount", "tax", "dueDate", "email", "notes", "noticeDays", "purchaseOrder"].includes(name)) }),
  "swaps quantity and price": (reading) => swap(reading, "lines.0.quantity", "lines.0.unitPrice"),
  "cuts names short": (reading) => ({
    fields: reading.fields.map((field) => (/^(supplier|provider|client|name|lines\.\d+\.description)$/.test(field.name) ? { ...field, text: (field.text ?? "").split(" ")[0] ?? "" } : field)),
  }),
  "ticks another box": (reading) => change(reading, /^(deepCleaning|windows|carpet)$/, (field) => ({ ...field, text: /x/i.test(field.text ?? "") ? "[ ]" : "[X]" })),
};

export interface Report {
  documents: number;
  statuses: Record<string, number>;
  fields: { right: number; total: number };
  silentErrors: number;
  /** Documents that did not end as they were expected to. */
  surprises: string[];
  careless: Record<string, { approved: number; silent: number }>;
  text: string;
}

export async function scoreSet({ tenantId, ...options }: ReaderOptions & { tenantId: TenantId }): Promise<Report> {
  const set = samples();
  const outcomes = await processSet(tenantId, options, set);
  const statuses: Record<string, number> = {};
  const fields = { right: 0, total: 0 };
  const surprises: string[] = [];
  let documents = 0;
  for (const { sample, documents: found } of outcomes) {
    documents += found.length;
    for (const document of found) statuses[document.status] = (statuses[document.status] ?? 0) + 1;
    for (const [index, expected] of sample.expected.entries()) {
      const document = found[index];
      const status = document?.status === "exported" ? "approved" : document?.status;
      if (status !== expected.status) surprises.push(`${sample.name}: ${status ?? "missing"} instead of ${expected.status}`);
      const names = Object.keys(expected.values ?? {});
      fields.total += names.length;
      fields.right += document === undefined ? 0 : names.filter((name) => sameValue(document.fields[name]?.value, expected.values?.[name])).length;
    }
  }
  const silent = silentErrors(outcomes);

  const careless: Report["careless"] = {};
  const missed: string[] = [];
  for (const [name, wrong] of Object.entries(CARELESS)) {
    const results = await processSet(tenantId, { ...options, change: wrong }, set);
    const errors = silentErrors(results);
    careless[name] = { approved: results.flatMap(({ documents: found }) => found.filter(passed)).length, silent: errors.length };
    missed.push(...errors.map((error) => `${name}: ${error}`));
  }
  const total = silent.length + missed.length;

  const text = [
    `${set.length} files, ${documents} documents: ${Object.entries(statuses).map(([status, count]) => `${count} ${status.replace("_", " ")}`).join(", ")}`,
    `Fields read right by the mock model: ${fields.right} of ${fields.total} (${((100 * fields.right) / fields.total).toFixed(1)}%). This is not the quality of a real model.`,
    ...surprises.map((line) => `  Unexpected: ${line}`),
    "",
    "A model that reads badly, each in its own way (approved documents, and how many of them were wrong):",
    ...Object.entries(careless).map(([name, { approved, silent: wrong }]) => `  ${name.padEnd(34)} ${String(approved).padStart(3)} approved, ${wrong} wrong`),
    "",
    ...[...silent, ...missed].map((line) => `  SILENT ERROR: ${line}`),
    `Errors that passed without review: ${total}`,
  ].join("\n");
  return { documents, statuses, fields, silentErrors: total, surprises, careless, text };
}
