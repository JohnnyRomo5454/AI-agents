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

const ENDINGS = /(?:[\s,&]+(?:llc|inc|incorporated|ltd|limited|corp|corporation|company|co|llp|lp|plc|gmbh|kg|sa de cv|sapi de cv|s de rl de cv|s de rl|sapi|sas|slu|sl|sa))+$/;

const alphanumeric = (text: string): string => text.replace(/[^a-z0-9]+/g, "");

/** "ACME Supplies, L.L.C." and "Acme Supplies" are the same company. Only what a name ends with is left out. */
export const normal = (text: string): string => {
  const name = fold(text)
    // "L.L.C." and "S.A. de C.V." are the same as written without dots.
    .replace(/(?<!\p{L})(\p{L})\.(?=\p{L}\.|[\s,]|$)/gu, "$1")
    .replace(/[.,\s]+$/, "");
  return alphanumeric(name.replace(ENDINGS, "")) || alphanumeric(name);
};

/** The number of a document, without the way of writing it: "INV-0042" is "inv 0042". All of it counts. */
export const code = (text: string): string => alphanumeric(fold(text));

export const supplierKey = (supplier: string | null, number: string | null): string | null =>
  supplier === null || number === null || normal(supplier) === "" || code(number) === "" ? null : `${normal(supplier)}|${code(number)}`;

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
