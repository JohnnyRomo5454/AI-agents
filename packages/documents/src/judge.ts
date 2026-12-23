/* From the fields as they were checked to everything that is said about a document: rules, orders, duplicates. */
import type { DocumentStore, ExtractedField, ProcessedDocument, TenantId } from "@ai-agents/contracts";
import { applyRules, dataOf } from "./check.ts";
import type { DocumentType } from "./definition.ts";

export type Judged = Pick<ProcessedDocument, "fields" | "failedRules" | "warnings" | "duplicateKey" | "duplicateOf" | "derived">;

export async function judge(
  store: DocumentStore,
  tenantId: TenantId,
  definition: DocumentType,
  documentId: string,
  checked: Readonly<Record<string, ExtractedField>>,
  fileWarnings: readonly string[],
): Promise<Judged> {
  const { fields, failedRules } = applyRules(definition, checked);
  const data = dataOf(definition, fields);
  const warnings = [...fileWarnings];

  const own = definition.duplicateKey(data);
  const duplicateKey = own === null ? undefined : `${definition.type}|${own}`;
  let duplicateOf: string | undefined;
  // It may have had another key before a correction.
  await store.release(tenantId, documentId);
  if (duplicateKey !== undefined) {
    const owner = await store.claim(tenantId, duplicateKey, documentId);
    if (owner !== documentId) duplicateOf = owner;
  }

  const named = definition.match?.keyOf(data);
  if (definition.match !== undefined && named !== undefined && named !== null) {
    const owner = await store.owner(tenantId, `${named.type}|${named.key}`);
    const other = owner === null ? null : await store.get(tenantId, owner);
    const otherType = other?.document.type;
    if (other === null || otherType !== named.type) warnings.push(`The ${named.type.replaceAll("-", " ")} that it names is not here`);
    else warnings.push(...definition.match.compare(data, valuesAsData(other.document.fields)));
  }

  return {
    fields,
    failedRules,
    warnings,
    ...(duplicateKey === undefined ? {} : { duplicateKey }),
    ...(duplicateOf === undefined ? {} : { duplicateOf }),
    ...(definition.derive === undefined ? {} : { derived: definition.derive(data) }),
  };
}

/** The other document in the shape of its data, without knowing its definition: rows by their number. */
function valuesAsData(fields: Readonly<Record<string, ExtractedField>>): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const [name, { value }] of Object.entries(fields)) {
    const [first = name, row, column] = name.split(".");
    if (row === undefined || column === undefined) {
      data[first] = value;
      continue;
    }
    const rows = (data[first] ??= []) as Record<string, unknown>[];
    (rows[Number(row)] ??= {})[column] = value;
  }
  return Object.fromEntries(Object.entries(data).map(([name, value]) => [name, Array.isArray(value) ? value.filter(Boolean) : value]));
}
