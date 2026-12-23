import type { ProcessedDocument } from "@ai-agents/contracts";
import type { ReadingPolicy } from "./check.ts";
import type { DocumentType } from "./definition.ts";

/** What each business decides. The default of every doubt is a person. */
export interface DocumentPolicy extends ReadingPolicy {
  /** "auto" approves what passes every check. "review_from" asks a person from an amount on. */
  mode: "auto" | "review_all" | "review_from";
  /** For "review_from", by currency. A currency without an amount is always reviewed. */
  from?: Readonly<Record<string, number>>;
}

export const hasDoubt = ({ fields, failedRules, warnings = [] }: Pick<ProcessedDocument, "fields" | "failedRules" | "warnings">): boolean =>
  warnings.length > 0 || failedRules.length > 0 || Object.values(fields).some(({ confidence }) => confidence === "review");

/** Why the policy of the business wants a person, when nothing else does. */
export function askedByPolicy(policy: DocumentPolicy, definition: DocumentType, fields: ProcessedDocument["fields"]): string | undefined {
  if (policy.mode === "review_all") return "The business asks a person to look at every document";
  if (policy.mode === "auto" || definition.amountField === undefined) return undefined;
  const amount = fields[definition.amountField]?.value;
  const currency = fields.currency?.value;
  const limit = typeof currency === "string" ? policy.from?.[currency] : undefined;
  if (typeof amount !== "number" || limit === undefined) return "The business asks a person to look at this amount";
  return Math.abs(amount) >= limit ? `The business asks a person to look at amounts from ${limit} ${String(currency)}` : undefined;
}
