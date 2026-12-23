/*
 * Trust is computed here and never asked to the model: the quote is in the document, it holds the value, it stands
 * next to the right words, and the value can be read in only one way. What fails any of that waits for a person.
 */
import type { ExtractedField, ProcessedDocument } from "@ai-agents/contracts";
import type { Data, DocumentType, FieldKind, FieldSpec, ListSpec } from "./definition.ts";
import { toData } from "./definition.ts";
import type { Extraction, Source } from "./model.ts";
import type { Page } from "./read/pages.ts";
import { contains, currenciesIn, dateOrder, flat, isNegated, numberFormat, parseCheckbox, parseCurrency, parseDate, parseNumber, parseYesNo, type DateOrder, type NumberFormat } from "./values.ts";

export interface ReadingPolicy {
  /** Kinds that are accepted without a person when they come from a picture. None by default: nothing can be compared. */
  acceptFromScans?: readonly FieldKind[];
  /** What "$" means for this business. */
  defaultCurrency?: string;
  /** How this business writes "03/04/2026", for documents that do not show it. */
  dateOrder?: DateOrder;
}

export interface Formats {
  number?: NumberFormat;
  date?: DateOrder;
  currency?: string;
}

export type Reading = { value: unknown } | { problem: string };

/** A value as it is written, into the value of its kind. */
export function readValue(kind: FieldKind, text: string, formats: Formats): Reading {
  const written = text.trim();
  if (written === "") return { problem: "It is empty" };
  if (kind === "text") return { value: written.replace(/\s+/g, " ") };
  if (kind === "code") return { value: written.replace(/\s+/g, " ") };
  if (kind === "checkbox" || kind === "yesNo") {
    const value = kind === "checkbox" ? parseCheckbox(written) : parseYesNo(written);
    return value === undefined ? { problem: "It cannot be read as yes or no" } : { value };
  }
  if (kind === "currency") {
    const value = parseCurrency(written, formats.currency);
    return value === undefined ? { problem: "The currency is not clear" } : { value };
  }
  if (kind === "date") {
    const read = parseDate(written, formats.date);
    if (read === undefined) return { problem: "It is not a date" };
    return "date" in read ? { value: read.date } : { problem: `It can be ${read.either.join(" or ")}` };
  }
  const value = parseNumber(written, formats.number);
  return value === undefined ? { problem: "It is not a number, or it can be two different ones" } : { value };
}

interface Context {
  pages: readonly Page[];
  range: { from: number; to: number };
  policy: ReadingPolicy;
  formats: Formats;
}

const pageOf = ({ pages, range }: Context, number: number): Page | undefined => (number >= range.from && number <= range.to ? pages[number - 1] : undefined);
const textsOf = ({ pages, range }: Pick<Context, "pages" | "range">): string[] => pages.slice(range.from - 1, range.to).map(({ text }) => text);

/** A label counts when it is not part of a longer expression that means something else. */
function hasLabel(line: string, { labels = [], notLabels = [] }: Pick<FieldSpec, "labels" | "notLabels">): boolean {
  let rest = flat(line);
  for (const other of notLabels) rest = rest.replaceAll(flat(other), " | ");
  return labels.some((label) => contains(rest, label));
}

type Entry = Extraction["fields"][number];

/**
 * A name or a number of a document fills its cell: "Acme" is only a part of "Acme Supplies", and "PO-10" of
 * "PO-10-B". What can be before it in the cell is the label of the field.
 */
function isWholeValue(quote: string, text: string, { labels = [] }: FieldSpec): boolean {
  const wanted = flat(text);
  return quote.split(/\s{2,}|\t|\||:\s/).some((cell) => {
    const written = flat(cell).replace(/[.,;:]+$/, "");
    if (written === wanted.replace(/[.,;:]+$/, "")) return true;
    return labels.some((label) => flat(`${label} ${text}`) === written || flat(`${label}. ${text}`) === written || flat(`${label}:${text}`) === written);
  });
}

const BOXES = /\[\s*[x✓✔]?\s*\]|[☐☒☑]/giu;

interface Field extends ExtractedField {
  /** Where the model says that it is. */
  entry?: Entry;
}

const review = (value: unknown, issue: string, evidence?: ExtractedField["evidence"]): Field => ({ value, confidence: "review", issue, ...(evidence === undefined ? {} : { evidence }) });

const isFromPictures = (context: Context): boolean => textsOf(context).every((text) => text === "");

function missing(spec: FieldSpec, context: Context): Field {
  if (spec.optional !== true) return review(null, "It was not found");
  if (isFromPictures(context) && !(context.policy.acceptFromScans ?? []).includes(spec.kind)) return review(null, "Read from a picture: there is no text to compare");
  if (textsOf(context).some((text) => text.split("\n").some((line) => hasLabel(line, spec)))) return review(null, "The document mentions it and it was not read");
  return { value: null, confidence: "high" };
}

function checkEntry(spec: FieldSpec, entries: readonly Entry[], context: Context): Field {
  const [entry, ...others] = entries;
  if (entry === undefined || entry.text === null || entry.text.trim() === "") return missing(spec, context);
  if (others.some(({ text }) => text !== entry.text)) return review(null, "Two different values were read for it");

  const { text, page: number, quote } = entry;
  const reading = readValue(spec.kind, text, context.formats);
  const value = "value" in reading ? reading.value : null;
  const evidence = number !== undefined && number !== null && typeof quote === "string" ? { page: number, quote } : undefined;
  const fail = (issue: string): Field => ({ ...review(value, issue, evidence), entry });
  if (evidence === undefined) return fail("There is no quote of the document for it");
  const page = pageOf(context, evidence.page);
  if (page === undefined) return fail("Its page is not part of this document");
  if (page.kind !== "scan" && !contains(page.text, evidence.quote)) return fail("The quote is not in the document");
  if (!contains(evidence.quote, text)) return fail("The quote does not have the value");
  if (spec.labels !== undefined && !hasLabel(evidence.quote, spec)) return fail("The quote is not next to the words of this field");
  if (spec.labels === undefined && (spec.notLabels ?? []).some((label) => contains(evidence.quote, label))) return fail("The quote is about something else");
  if ((spec.kind === "text" || spec.kind === "code") && !isWholeValue(evidence.quote, text, spec)) return fail("The value is only a part of what is written there");
  if (spec.kind === "checkbox" && (evidence.quote.match(BOXES)?.length ?? 0) > 1) return fail("The line has more than one box, and it cannot be told which one is this");
  if ("problem" in reading) return fail(reading.problem);
  if ((spec.kind === "money" || spec.kind === "number") && typeof value === "number" && value > 0 && isSignLost(text, evidence.quote, page)) {
    return fail("It is written as a negative number");
  }
  if (page.kind === "scan" && !(context.policy.acceptFromScans ?? []).includes(spec.kind)) return fail("Read from a picture: there is no text to compare");
  return { value, confidence: "high", evidence, entry };
}

/** A model that copies a number without its mark of negative gives the money the other way round. */
function isSignLost(text: string, quote: string, page: Page): boolean {
  if (isNegated(quote, text)) return true;
  // The quote can stop just before the mark that follows the number.
  const lines = page.text.split("\n").filter((line) => contains(line, quote));
  return lines.length > 0 && lines.every((line) => isNegated(line, text));
}

/** The line of the titles of a list, and where each column begins in it. */
function headerOf(list: ListSpec, context: Context): Map<string, number> {
  let best = new Map<string, number>();
  for (const line of textsOf(context).flatMap((text) => text.split("\n"))) {
    const found = new Map<string, number>();
    const flatLine = flat(line);
    for (const [column, { header }] of Object.entries(list.columns)) {
      const word = [...header].sort((a, b) => b.length - a.length).find((one) => contains(flatLine, one));
      if (word !== undefined) found.set(column, flatLine.indexOf(flat(word)));
    }
    if (found.size > best.size && found.size >= 2) best = found;
  }
  return best;
}

/** Whether the values of a row can be read in its quote in the order of the titles: a price taken as a quantity cannot. */
function inOrder(row: readonly { column: string; text: string; quote: string }[], header: ReadonlyMap<string, number>): boolean {
  if (row.some(({ column }) => !header.has(column))) return false;
  let rest = flat(row[0]?.quote ?? "");
  for (const { text } of [...row].sort((a, b) => (header.get(a.column) ?? 0) - (header.get(b.column) ?? 0))) {
    const needle = flat(text);
    let at = rest.indexOf(needle);
    // The first complete one: "2" is not the end of "12".
    while (at !== -1 && !contains(rest.slice(Math.max(0, at - 1), at + needle.length + 2), needle)) at = rest.indexOf(needle, at + 1);
    if (at === -1) return false;
    rest = rest.slice(at + needle.length);
  }
  return true;
}

function checkList(name: string, list: ListSpec, raw: Extraction, context: Context): Record<string, Field> {
  const rows = [...new Set(raw.fields.flatMap((entry) => new RegExp(`^${name}\\.(0|[1-9]\\d{0,2})\\.`).exec(entry.name)?.[1] ?? []))].map(Number).sort((a, b) => a - b);
  if (rows.length === 0) return list.optional === true && !isFromPictures(context) ? {} : { [name]: review(null, "No rows were found") };

  const header = headerOf(list, context);
  const used = new Map<string, number>();
  const fields: Record<string, Field> = {};
  for (const row of rows) {
    const cells = Object.entries(list.columns).map(([column, spec]) => ({
      column,
      key: `${name}.${row}.${column}`,
      field: checkEntry(spec, raw.fields.filter((entry) => entry.name === `${name}.${row}.${column}`), context),
    }));
    const read = cells.flatMap(({ column, field }) => (field.entry?.text && field.evidence ? [{ column, text: field.entry.text, quote: field.evidence.quote, page: field.evidence.page }] : []));
    const [first] = read;
    let problem: string | undefined;
    if (first !== undefined) {
      const line = `${first.page} ${flat(first.quote)}`;
      const times = used.get(line) ?? 0;
      used.set(line, times + 1);
      const lines = (pageOf(context, first.page)?.text ?? "").split("\n").filter((one) => flat(one) === flat(first.quote)).length;
      if (read.some(({ quote }) => flat(quote) !== flat(first.quote))) problem = "The values of the row come from different lines";
      else if (times > 0 && times >= lines) problem = "The same line was read twice";
      else if (header.size === 0) problem = "The titles of the columns were not found";
      else if (!inOrder(read, header)) problem = "The values are not in the order of the titles of the columns";
    }
    for (const { key, field } of cells) {
      fields[key] = problem !== undefined && field.confidence === "high" && field.value !== null ? { ...field, confidence: "review", issue: problem } : field;
    }
  }
  return fields;
}

export interface CheckInput extends Source {
  definition: DocumentType;
  raw: Extraction;
  /** The same fields read from the picture alone, when the text of a scan was made by a program. */
  second?: Extraction;
  policy: ReadingPolicy;
}

export function formatsOf(raw: Extraction, source: Pick<Source, "pages" | "range">, policy: ReadingPolicy): Formats {
  const texts = textsOf(source);
  const all = texts.some((text) => text !== "") ? texts : raw.fields.flatMap(({ quote }) => (typeof quote === "string" ? [quote] : []));
  const number = numberFormat(all);
  const date = dateOrder(all) ?? policy.dateOrder;
  return { ...(number === undefined ? {} : { number }), ...(date === undefined ? {} : { date }), ...(policy.defaultCurrency === undefined ? {} : { currency: policy.defaultCurrency }) };
}

function fieldsOf({ definition, raw, pages, range, policy }: CheckInput): Record<string, Field> {
  const context: Context = { pages, range, policy, formats: formatsOf(raw, { pages, range }, policy) };
  const fields: Record<string, Field> = {};
  for (const [name, spec] of Object.entries(definition.fields)) {
    if (spec.kind === "list") Object.assign(fields, checkList(name, spec, raw, context));
    else fields[name] = checkEntry(spec, raw.fields.filter((entry) => entry.name === name), context);
  }
  return fields;
}

const same = (a: unknown, b: unknown): boolean => (typeof a === "string" && typeof b === "string" ? flat(a) === flat(b) : a === b);

export function checkFields(input: CheckInput): Record<string, ExtractedField> {
  const fields = fieldsOf(input);
  const isOcr = input.pages.slice(input.range.from - 1, input.range.to).some(({ kind }) => kind === "ocr");
  if (isOcr) {
    // Two readings of the same paper: of the text that a program read, and of the picture itself.
    const picture = input.second === undefined ? {} : fieldsOf({ ...input, raw: input.second, pages: input.pages.map((page) => ({ ...page, text: "", kind: "scan" })), policy: { ...input.policy, acceptFromScans: ALL_KINDS } });
    for (const name of new Set([...Object.keys(fields), ...Object.keys(picture)])) {
      const field = fields[name] ?? { value: null, confidence: "high" as const };
      if (field.confidence === "high" && !same(field.value, picture[name]?.value ?? null)) fields[name] = { ...field, confidence: "review", issue: "The text and the picture do not agree" };
    }
  }
  return Object.fromEntries(Object.entries(fields).map(([name, { entry: _, ...field }]) => [name, field]));
}

const ALL_KINDS: readonly FieldKind[] = ["text", "code", "money", "number", "date", "currency", "checkbox", "yesNo"];

export const valuesOf = (fields: Readonly<Record<string, ExtractedField>>): Data =>
  Object.fromEntries(Object.entries(fields).map(([name, { value }]) => [name, value]));

export const dataOf = (definition: DocumentType, fields: Readonly<Record<string, ExtractedField>>): Data => toData(definition.fields, valuesOf(fields));

/** Runs the business rules and marks the fields of the ones that fail. */
export function applyRules(
  definition: DocumentType,
  fields: Readonly<Record<string, ExtractedField>>,
): { fields: Record<string, ExtractedField>; failedRules: ProcessedDocument["failedRules"] } {
  const data = dataOf(definition, fields);
  const marked = { ...fields };
  const failedRules: ProcessedDocument["failedRules"] = [];
  for (const rule of definition.rules) {
    const result = rule.check(data);
    if (result === true) continue;
    failedRules.push({ id: rule.id, message: result });
    for (const [name, field] of Object.entries(marked)) {
      if (rule.fields.some((one) => name === one || name.startsWith(`${one}.`)) && field.confidence === "high") {
        marked[name] = { ...field, confidence: "review", issue: result };
      }
    }
  }
  return { fields: marked, failedRules };
}

/** What a person has to look at and is not about one field. */
export function warningsOf(definition: DocumentType, { pages, range }: Pick<Source, "pages" | "range">, signalsIn?: (text: string) => string[]): string[] {
  const own = pages.slice(range.from - 1, range.to);
  const text = own.map((page) => page.text).join("\n");
  const warnings: string[] = [];
  if (own.some(({ hasHiddenText }) => hasHiddenText)) warnings.push("It has text that nobody who opens it can see");
  if (signalsIn !== undefined && signalsIn(text).length > 0) warnings.push("It has text that tries to give orders to a program");
  const currencies = currenciesIn(text);
  if (currencies.length > 1) warnings.push(`It names two currencies: ${currencies.join(" and ")}`);

  const amount = definition.amountField === undefined ? undefined : definition.fields[definition.amountField];
  if (amount !== undefined && amount.kind !== "list") {
    const format = numberFormat([text]);
    const totals = new Set(
      text.split("\n").flatMap((line) => {
        if (!hasLabel(line, amount)) return [];
        const written = line.match(/-?\d[\d.,]*\d|\d/g)?.at(-1);
        const value = written === undefined ? undefined : parseNumber(written, format);
        return value === undefined || !/[.,]\d{2}(?!\d)/.test(written ?? "") ? [] : [Math.abs(value)];
      }),
    );
    if (totals.size > 1) warnings.push("It shows different totals: it may be more than one document");
  }
  return warnings;
}

