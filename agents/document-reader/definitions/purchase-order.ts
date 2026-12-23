import { defineDocument } from "@ai-agents/documents";
import { eachLine, isSame, lines, money, sumOf, supplierKey, type Line } from "./shared.ts";

export interface PurchaseOrder {
  buyer: string | null;
  supplier: string | null;
  number: string | null;
  date: string | null;
  currency: string | null;
  lines: Line[];
  total: number | null;
}

export const purchaseOrder = defineDocument<PurchaseOrder>({
  type: "purchase-order",
  version: 1,
  description: "A purchase order: what a business asks a supplier to send",
  fields: {
    buyer: { kind: "text", description: "Who orders", optional: true, labels: ["buyer", "ordered by", "comprador"] },
    supplier: { kind: "text", description: "Who receives the order", labels: ["supplier", "vendor", "proveedor"] },
    number: { kind: "code", description: "Number of the order", labels: ["purchase order no", "po number", "po no", "orden de compra no"] },
    date: { kind: "date", description: "Date of the order", labels: ["date", "fecha"] },
    currency: { kind: "currency", description: "Currency of the amounts", labels: ["currency", "moneda", "total"] },
    lines,
    total: { kind: "money", description: "Total of the order", labels: ["total"], notLabels: ["subtotal", "line total"] },
  },
  amountField: "total",
  supplierField: "supplier",
  rules: [
    { id: "lines", fields: ["lines"], check: (data) => eachLine(data.lines) },
    {
      id: "total",
      fields: ["lines", "total"],
      check: ({ total, lines: rows }) => {
        const sum = sumOf(rows);
        return sum === null || total === null || isSame(sum, total) || `The lines add up to ${money(sum)}, and the total says ${money(total)}`;
      },
    },
  ],
  duplicateKey: ({ supplier, number }) => supplierKey(supplier, number),
});
