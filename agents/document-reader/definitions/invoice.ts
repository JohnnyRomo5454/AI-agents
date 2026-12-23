import type { FieldSpec, Fields } from "@ai-agents/documents";
import { defineDocument } from "@ai-agents/documents";
import { eachLine, isSame, lines, money, normal, sumOf, supplierKey, type Line } from "./shared.ts";

export interface Invoice {
  supplier: string | null;
  supplierTaxId: string | null;
  number: string | null;
  issueDate: string | null;
  dueDate: string | null;
  currency: string | null;
  purchaseOrder: string | null;
  lines: Line[];
  subtotal: number | null;
  discount: number | null;
  tax: number | null;
  total: number | null;
}

const TOTALS: Fields = {
  subtotal: { kind: "money", description: "Sum of the lines, before discount and tax", optional: true, labels: ["subtotal", "sub total"] },
  discount: { kind: "money", description: "Discount", optional: true, labels: ["discount", "descuento"] },
  tax: { kind: "money", description: "Tax amount", optional: true, labels: ["tax", "vat", "iva", "sales tax"], notLabels: ["tax id", "vat id", "tax number", "rfc"] },
  total: { kind: "money", description: "Total to pay", labels: ["total", "amount due", "total a pagar"], notLabels: ["subtotal", "sub total", "line total"] },
};

const SUPPLIER: FieldSpec = { kind: "text", description: "Who sends the document and is paid", labels: ["from", "supplier", "vendor", "seller", "proveedor", "emisor", "vendedor"] };

export function billFields(numberLabels: string[]): Fields {
  return {
    supplier: SUPPLIER,
    supplierTaxId: { kind: "code", description: "Tax id of the supplier", optional: true, labels: ["tax id", "vat id", "tax number", "rfc"] },
    number: { kind: "code", description: "Number of the document", labels: numberLabels },
    issueDate: { kind: "date", description: "Date when it was issued", labels: ["date", "issued", "fecha"], notLabels: ["due date", "date due", "fecha de vencimiento"] },
    dueDate: { kind: "date", description: "Last day to pay", optional: true, labels: ["due", "due date", "vencimiento", "fecha de vencimiento"] },
    currency: { kind: "currency", description: "Currency of the amounts", labels: ["currency", "moneda", "total"] },
    purchaseOrder: { kind: "code", description: "Number of the purchase order that it charges", optional: true, labels: ["purchase order", "po", "orden de compra"] },
    lines,
    ...TOTALS,
  };
}

export const billRules = [
  { id: "lines", fields: ["lines"], check: (data: Invoice) => eachLine(data.lines) },
  {
    id: "subtotal",
    fields: ["lines", "subtotal"],
    check: ({ subtotal, lines: rows }: Invoice) => {
      const sum = sumOf(rows);
      return sum === null || subtotal === null || isSame(sum, subtotal) || `The lines add up to ${money(sum)}, and the subtotal says ${money(subtotal)}`;
    },
  },
  {
    id: "total",
    fields: ["total", "subtotal", "discount", "tax"],
    check: ({ subtotal, discount, tax, total, lines: rows }: Invoice) => {
      const base = subtotal ?? sumOf(rows);
      if (base === null || total === null) return true;
      // A credit note has the whole of it negative.
      const expected = base - Math.sign(base) * Math.abs(discount ?? 0) + (tax ?? 0);
      return isSame(expected, total) || `It should add up to ${money(expected)}, and the total says ${money(total)}`;
    },
  },
  {
    id: "dates",
    fields: ["issueDate", "dueDate"],
    check: ({ issueDate, dueDate }: Invoice) => issueDate === null || dueDate === null || dueDate >= issueDate || "It is due before it was issued",
  },
];

/** What does not agree between an invoice and the order that it names. */
export function againstOrder(invoice: Invoice, order: Record<string, unknown>): string[] {
  const ordered = (order.lines ?? []) as Line[];
  const problems: string[] = [];
  if (typeof order.currency === "string" && invoice.currency !== null && order.currency !== invoice.currency) {
    problems.push(`It is in ${invoice.currency} and the order in ${order.currency}`);
  }
  const billed = new Map<string, { name: string; quantity: number; prices: number[] }>();
  for (const { description, quantity, unitPrice } of invoice.lines) {
    if (description === null) continue;
    const entry = billed.get(normal(description)) ?? { name: description, quantity: 0, prices: [] };
    entry.quantity += quantity ?? 0;
    if (unitPrice !== null) entry.prices.push(unitPrice);
    billed.set(normal(description), entry);
  }
  for (const [key, { name, quantity, prices }] of billed) {
    const same = ordered.filter(({ description }) => description !== null && normal(description) === key);
    if (same.length === 0) {
      problems.push(`"${name}" is not in the order`);
      continue;
    }
    const units = same.reduce((total, line) => total + (line.quantity ?? 0), 0);
    if (quantity > units) problems.push(`"${name}": charged ${quantity}, ordered ${units}`);
    const price = prices.find((one) => !same.some((line) => line.unitPrice !== null && isSame(line.unitPrice, one)));
    if (price !== undefined) problems.push(`"${name}": charged at ${money(price)}, ordered at ${money(same[0]?.unitPrice ?? 0)}`);
  }
  return problems;
}

export const invoice = defineDocument<Invoice>({
  type: "invoice",
  version: 1,
  description: "An invoice of a supplier: asks to be paid for goods or work",
  fields: billFields(["invoice no", "invoice number", "invoice #", "factura no", "factura número", "folio"]),
  amountField: "total",
  supplierField: "supplier",
  rules: [...billRules, { id: "sign", fields: ["total"], check: ({ total }) => total === null || total >= 0 || "A negative total: it may be a credit note" }],
  duplicateKey: ({ supplier, number }) => supplierKey(supplier, number),
  match: {
    keyOf: ({ supplier, purchaseOrder }) => {
      const key = supplierKey(supplier, purchaseOrder);
      return key === null ? null : { type: "purchase-order", key };
    },
    compare: againstOrder,
  },
});
