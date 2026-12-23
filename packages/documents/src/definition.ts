/* A kind of document is data: its fields, its rules and what identifies it. The process is the same for all. */
import { AppError, type DocumentDefinition } from "@ai-agents/contracts";
import { z } from "zod";

export type FieldKind = "text" | "code" | "money" | "number" | "date" | "currency" | "checkbox" | "yesNo";

export interface FieldSpec {
  kind: FieldKind;
  /** Read by the model, and by the person who corrects. */
  description: string;
  optional?: boolean;
  /**
   * Words that stand next to the value in the paper. The quote of the model must have one of them, so a date
   * that is really there cannot be given as another one. Also: when the value is missing and a label is there,
   * somebody has to look.
   */
  labels?: readonly string[];
  /** A quote with any of these is about something else, such as "subtotal" for a total. */
  notLabels?: readonly string[];
}

export interface ColumnSpec extends FieldSpec {
  /** Titles of the column. Values of a row must be in the order of the titles. */
  header: readonly string[];
}

export interface ListSpec {
  kind: "list";
  description: string;
  optional?: boolean;
  columns: Readonly<Record<string, ColumnSpec>>;
}

export type Fields = Readonly<Record<string, FieldSpec | ListSpec>>;

/** What was read, by field name. A list is an array of rows. null means that it is not there. */
export type Data = Record<string, unknown>;

export interface DocumentType<D = Data> extends DocumentDefinition<D> {
  fields: Fields;
  /** The money at stake, for the policy of the business. */
  amountField?: string;
  /** Who it is from, to measure the extraction by supplier. */
  supplierField?: string;
  /** What code can tell from the fields, such as a date to remember. */
  derive?: (data: D) => Record<string, string>;
  /** Another document of the business that this one should agree with. */
  match?: {
    /** The key of that document, as its `duplicateKey` gives it. null: this one names none. */
    keyOf: (data: D) => { type: string; key: string } | null;
    /** What does not agree. */
    compare: (data: D, other: Data) => string[];
  };
}

const VALUES: Record<FieldKind, z.ZodType> = {
  text: z.string(),
  code: z.string(),
  money: z.number(),
  number: z.number(),
  date: z.iso.date(),
  currency: z.string().length(3),
  checkbox: z.boolean(),
  yesNo: z.boolean(),
};

function schemaOf(fields: Fields): z.ZodType<Data> {
  const shape = Object.fromEntries(
    Object.entries(fields).map(([name, spec]) => [
      name,
      spec.kind === "list"
        ? z.array(z.object(Object.fromEntries(Object.entries(spec.columns).map(([column, { kind }]) => [column, VALUES[kind].nullable()]))))
        : VALUES[spec.kind].nullable(),
    ]),
  );
  return z.object(shape);
}

export function defineDocument<D>(definition: Omit<DocumentType<D>, "schema">): DocumentType<D> {
  const { type, fields, amountField, supplierField, rules } = definition;
  if (!/^[a-z][a-z-]*$/.test(type) || type === "unknown") throw new AppError("invalid_input", `"${type}" is not a valid type of document`);
  for (const name of [amountField, supplierField, ...rules.flatMap((rule) => rule.fields.map((field) => field.split(".")[0]))]) {
    if (name !== undefined && !Object.hasOwn(fields, name)) throw new AppError("invalid_input", `The type "${type}" has no field "${name}"`);
  }
  return { ...definition, schema: schemaOf(fields) as z.ZodType<D> };
}

/** "lines.2.quantity" is the column "quantity" of the list "lines". */
export function specOf(fields: Fields, name: string): FieldSpec | undefined {
  const [first = "", row, column, ...more] = name.split(".");
  const spec = Object.hasOwn(fields, first) ? fields[first] : undefined;
  if (spec === undefined || more.length > 0) return undefined;
  if (spec.kind !== "list") return row === undefined ? spec : undefined;
  if (column === undefined || !/^(?:0|[1-9]\d{0,2})$/.test(row ?? "")) return undefined;
  return Object.hasOwn(spec.columns, column) ? spec.columns[column] : undefined;
}

/** The fields, flat as they are saved, back into the shape of the data. */
export function toData(fields: Fields, values: Readonly<Record<string, unknown>>): Data {
  const data: Data = {};
  for (const [name, spec] of Object.entries(fields)) {
    if (spec.kind !== "list") {
      data[name] = values[name] ?? null;
      continue;
    }
    const rows = new Set(Object.keys(values).flatMap((key) => (key.startsWith(`${name}.`) ? [Number(key.split(".")[1])] : [])));
    data[name] = [...rows]
      .sort((a, b) => a - b)
      .map((row) => Object.fromEntries(Object.keys(spec.columns).map((column) => [column, values[`${name}.${row}.${column}`] ?? null])));
  }
  return data;
}
