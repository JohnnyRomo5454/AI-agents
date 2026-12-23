import { defineDocument } from "@ai-agents/documents";
import { billFields, billRules, type Invoice } from "./invoice.ts";
import { supplierKey } from "./shared.ts";

export const creditNote = defineDocument<Invoice>({
  type: "credit-note",
  version: 1,
  description: "A credit note of a supplier: gives back money of an invoice",
  fields: billFields(["credit note no", "credit note number", "nota de crédito no", "folio"]),
  amountField: "total",
  supplierField: "supplier",
  rules: billRules,
  duplicateKey: ({ supplier, number }) => supplierKey(supplier, number),
});
