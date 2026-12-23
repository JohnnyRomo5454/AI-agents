/* What several kinds of documents have in common: rows that add up, and names that are compared. */
import { fold } from "@ai-agents/core";
import type { ColumnSpec, ListSpec } from "@ai-agents/documents";

export interface Line {
  description: string | null;
  quantity: number | null;
  unitPrice: number | null;
  amount: number | null;
}

const column = (kind: ColumnSpec["kind"], description: string, header: string[]): ColumnSpec => ({ kind, description, header });

export const lines: ListSpec = {
  kind: "list",
  description: "The lines of what is bought or charged",
  columns: {
    description: column("text", "What it is", ["description", "item", "concepto", "descripción"]),
    quantity: column("number", "How many", ["qty", "quantity", "cant", "cantidad"]),
    unitPrice: column("money", "Price of one", ["unit price", "price", "precio unitario", "precio"]),
    amount: column("money", "Total of the line", ["amount", "line total", "importe"]),
  },
};

/** One cent: businesses round each line or the whole, and both are right. */
export const isSame = (a: number, b: number): boolean => Math.abs(a - b) <= 0.0101;

export const money = (value: number): string => value.toFixed(2);

/** "ACME Supplies, LLC" and "Acme Supplies" are the same company, and "INV-0042" the same as "inv 0042". */
export const normal = (text: string): string =>
  fold(text)
    .replace(/(?<![a-z])(?:llc|inc|ltd|corp|co|sa de cv|s\.a\. de c\.v\.|s de rl|sapi)(?![a-z])\.?/g, "")
    .replace(/[^a-z0-9]+/g, "");

export const supplierKey = (supplier: string | null, number: string | null): string | null =>
  supplier === null || number === null || normal(supplier) === "" || normal(number) === "" ? null : `${normal(supplier)}|${normal(number)}`;

export function eachLine(rows: readonly Line[]): true | string {
  for (const [index, { quantity, unitPrice, amount }] of rows.entries()) {
    if (quantity === null || unitPrice === null || amount === null) continue;
    if (!isSame(quantity * unitPrice, amount)) return `Line ${index + 1}: ${quantity} x ${money(unitPrice)} is not ${money(amount)}`;
  }
  return true;
}

/** null when a line has no amount: then nothing can be said. */
export const sumOf = (rows: readonly Line[]): number | null =>
  rows.length === 0 || rows.some(({ amount }) => amount === null) ? null : rows.reduce((total, { amount }) => total + (amount ?? 0), 0);
