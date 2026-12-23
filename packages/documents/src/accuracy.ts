/* How right the reading is, measured with what people corrected. Only what a person looked at counts. */
import type { DocumentStore, ProcessedDocument, TenantId } from "@ai-agents/contracts";
import type { DocumentType } from "./definition.ts";

export interface Accuracy {
  /** Values that a person approved. */
  read: number;
  /** Of them, the ones that they had to change. */
  corrected: number;
}

export interface AccuracyReport {
  documents: number;
  fields: Record<string, Accuracy>;
  suppliers: Record<string, Accuracy>;
}

const count = (into: Record<string, Accuracy>, key: string, wasCorrected: boolean): void => {
  const entry = (into[key] ??= { read: 0, corrected: 0 });
  entry.read += 1;
  if (wasCorrected) entry.corrected += 1;
};

export function accuracyOf(documents: readonly ProcessedDocument[], definitions: readonly DocumentType[]): AccuracyReport {
  const report: AccuracyReport = { documents: 0, fields: {}, suppliers: {} };
  for (const document of documents) {
    if (document.decision?.action !== "approved") continue;
    report.documents += 1;
    const supplierField = definitions.find(({ type }) => type === document.type)?.supplierField;
    const supplier = supplierField === undefined ? undefined : document.fields[supplierField]?.value;
    const corrected = new Set(document.corrections.map(({ field }) => field));
    const names = new Set([...Object.keys(document.fields), ...corrected]);
    for (const name of names) {
      // Rows count together: "lines.quantity".
      count(report.fields, `${document.type}.${name.replace(/\.\d+\./, ".")}`, corrected.has(name));
      if (typeof supplier === "string") count(report.suppliers, supplier, corrected.has(name));
    }
  }
  return report;
}

export async function accuracy(store: DocumentStore, tenantId: TenantId, definitions: readonly DocumentType[]): Promise<AccuracyReport> {
  const documents: ProcessedDocument[] = [];
  let cursor: string | undefined;
  do {
    const page = await store.list(tenantId, {}, { limit: 200, ...(cursor === undefined ? {} : { cursor }) });
    documents.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  return accuracyOf(documents, definitions);
}
