/*
 * `npm run demo:documents`. A folder of documents goes in; the data, the warnings and what waits for a person come
 * out. Without a folder it writes its own invented documents first. To read another one:
 * `npm run demo:documents -- path/to/folder`. A folder inside it holds the photos of one paper.
 *
 * The model is a mock: it reads the PDFs that are laid out like the invented ones, and no real pictures.
 */
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AppError, type ProcessedDocument, type TenantId } from "@ai-agents/contracts";
import { accuracyOf, DocumentReview, toCsv, toJson } from "@ai-agents/documents";
import { createGuards } from "@ai-agents/guards";
import { definitions } from "../definitions/index.ts";
import { createReader } from "../run.ts";
import { samples } from "../testset/index.ts";

const TENANT = "bright-home" as TenantId;
const OUTPUT = "out";
const EXTENSION: Record<string, string> = { "%PDF": "pdf", "\x89PNG": "png" };

/** The invented documents, numbered: a purchase order has to arrive before the invoice that names it. */
async function writeSamples(folder: string): Promise<void> {
  for (const [index, { name, files }] of samples().entries()) {
    const numbered = `${String(index + 1).padStart(2, "0")}-${name}`;
    const extension = (content: Uint8Array): string => EXTENSION[Buffer.from(content.subarray(0, 4)).toString("latin1")] ?? "pdf";
    const [first, ...others] = files;
    if (first === undefined) continue;
    if (others.length === 0) {
      await writeFile(join(folder, `${numbered}.${extension(first.content)}`), first.content);
      continue;
    }
    await mkdir(join(folder, numbered), { recursive: true });
    for (const [page, { content }] of files.entries()) await writeFile(join(folder, numbered, `${page + 1}.${extension(content)}`), content);
  }
}

/** Each file is a document; a folder is one document in several photos. */
async function readFolder(folder: string): Promise<{ name: string; files: { name: string; content: Uint8Array }[] }[]> {
  const entries = (await readdir(folder, { withFileTypes: true })).filter(({ name }) => name !== OUTPUT && !name.startsWith("."));
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return Promise.all(
    entries.map(async (entry) => {
      const path = join(folder, entry.name);
      const names = entry.isDirectory() ? (await readdir(path)).sort() : [""];
      const files = await Promise.all(names.map(async (name) => ({ name: name === "" ? entry.name : name, content: new Uint8Array(await readFile(join(path, name))) })));
      return { name: entry.name, files };
    }),
  );
}

/** The first fields of its type that have a value, as one line. */
function summary({ type, fields }: ProcessedDocument): string {
  const names = Object.entries(definitions.find((one) => one.type === type)?.fields ?? {}).flatMap(([name, spec]) => (spec.kind === "list" ? [] : [name]));
  const values = names.flatMap((name) => {
    const value = fields[name]?.value;
    return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? [`${name}: ${String(value)}`] : [];
  });
  return values.slice(0, 5).join(" · ");
}

function reasons({ warnings = [], failedRules, fields, duplicateOf }: ProcessedDocument): string[] {
  const doubts = Object.entries(fields).flatMap(([name, { confidence, issue }]) => (confidence === "review" ? [{ name, issue: issue ?? "not sure" }] : []));
  const byIssue = new Map<string, string[]>();
  for (const { name, issue } of doubts) byIssue.set(issue, [...(byIssue.get(issue) ?? []), name]);
  const said = new Set([...warnings, ...failedRules.map(({ message }) => message)]);
  return [
    ...said,
    ...[...byIssue].flatMap(([issue, names]) => (said.has(issue) ? [] : [`${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""}: ${issue}`])),
    ...(duplicateOf === undefined ? [] : [`It had already arrived as ${duplicateOf}`]),
  ];
}

const given = process.argv[2];
const folder = given === undefined ? await mkdtemp(join(tmpdir(), "documents-")) : resolve(process.env.INIT_CWD ?? ".", given);
if (given === undefined) await writeSamples(folder);
const output = join(folder, OUTPUT);
await mkdir(output, { recursive: true });

const guards = createGuards();
const reader = createReader({ signalsIn: (text) => guards.signalsIn(text) });
console.log(`Reading ${folder}\n`);

const names = new Map<string, string>();
for (const { name, files } of await readFolder(folder)) {
  try {
    const { created, document } = await reader.process.receive(TENANT, { files });
    if (created) names.set(document.id, name);
    else console.log(`${name}\n  the same file as ${names.get(document.id) ?? document.id}\n`);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    console.log(`${name}\n  refused: ${error.message}\n`);
    continue;
  }
  await reader.store.drain();
}

/** Several documents of one file share the start of their id. */
const fileOf = ({ id }: ProcessedDocument): string => id.replace(/-\d+$/, "");
const nameOf = (document: ProcessedDocument): string => names.get(fileOf(document)) ?? document.id;
const inOrder = async (): Promise<ProcessedDocument[]> =>
  (await reader.documentsOf(TENANT)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)) || (a.pages?.from ?? 0) - (b.pages?.from ?? 0));

const documents = await inOrder();
for (const document of documents) {
  const isShared = documents.filter((one) => fileOf(one) === fileOf(document)).length > 1;
  const pages = isShared && document.pages !== undefined ? ` (pages ${document.pages.from}-${document.pages.to})` : "";
  console.log(`${nameOf(document)}${pages}  ${document.type}  ${document.status.toUpperCase()}`);
  if (summary(document) !== "") console.log(`  ${summary(document)}`);
  if (document.status !== "approved") for (const reason of reasons(document)) console.log(`  ! ${reason}`);
}

const count = (status: ProcessedDocument["status"]): number => documents.filter((one) => one.status === status).length;
console.log(`\nDocuments: ${documents.length}. Approved: ${count("approved")}. Waiting for a person: ${count("needs_review")}. Repeated: ${count("duplicate")}. Could not be read: ${count("failed")}.`);

// What a person does with one that waits: here, the invoice whose total does not add up.
const wrong = documents.find((document) => document.status === "needs_review" && document.failedRules.some(({ id }) => id === "total"));
if (wrong !== undefined) {
  const review = new DocumentReview(reader.process);
  const total = (Number(wrong.fields.subtotal?.value ?? 0) + Number(wrong.fields.tax?.value ?? 0) - Number(wrong.fields.discount?.value ?? 0)).toFixed(2);
  const corrected = await review.correct(TENANT, wrong.id, [{ field: "total", value: total }], "user:ana");
  const approved = await review.approve(TENANT, wrong.id, { by: "user:ana", revision: corrected.revision ?? 0 });
  await reader.store.drain();
  console.log(`\nA person corrects ${nameOf(wrong)}: total ${String(wrong.fields.total?.value)} becomes ${total}, and approves it (${approved.status}).`);
  const report = accuracyOf(await reader.documentsOf(TENANT), definitions);
  console.log(`Accuracy of what people looked at: invoice.total read ${report.fields["invoice.total"]?.read ?? 0}, corrected ${report.fields["invoice.total"]?.corrected ?? 0}.`);
}

const final = await inOrder();
const approved = final.filter(({ status }) => status === "approved" || status === "exported");
await writeFile(join(output, "approved.csv"), toCsv(approved, definitions));
await writeFile(join(output, "approved.json"), toJson(approved, definitions));
const pending = final.filter(({ status }) => status !== "approved" && status !== "exported").map((document) => ({ file: nameOf(document), status: document.status, reasons: reasons(document) }));
await writeFile(join(output, "pending.json"), `${JSON.stringify(pending, null, 2)}\n`);
console.log(`\nWritten in ${output}: approved.csv, approved.json and pending.json.`);
