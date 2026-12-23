/*
 * What a person does with a document that waits: correct it, approve it, reject it, say its type or try again.
 * Every decision is written down with who took it, and every correction with what was there before.
 */
import { AppError, type DocumentRecord, type ProcessedDocument, type TenantId } from "@ai-agents/contracts";
import { readValue, type Formats } from "./check.ts";
import { specOf, type DocumentType } from "./definition.ts";
import { judge } from "./judge.ts";
import type { DocumentProcess } from "./process.ts";
import { bumped, jobFor, workSchema, type Work } from "./state.ts";

export interface Correction {
  field: string;
  /** As it is written, or already a number or a yes. null: it is not in the document. */
  value: string | number | boolean | null;
}

export interface Approval {
  by: string;
  /** The revision that the person saw. */
  revision: number;
  /** Approve although a rule fails or it looks repeated. The person takes it on. */
  anyway?: boolean;
  note?: string;
}

const CHANGED = "It changed after you saw it. Look at it again";
/** Where a person can act. A document that the process still works on is left alone. */
const WAITING: readonly ProcessedDocument["status"][] = ["needs_review", "duplicate", "failed"];

export class DocumentReview {
  readonly #process: DocumentProcess;

  constructor(process: DocumentProcess) {
    this.#process = process;
  }

  async #load(tenantId: TenantId, documentId: string): Promise<{ record: DocumentRecord; work: Work }> {
    const record = await this.#process.deps.store.get(tenantId, documentId);
    if (record === null) throw new AppError("not_found", "There is no such document");
    return { record, work: workSchema.parse(record.work) };
  }

  /** The key of a document is the one that was saved with it, also after a change that could not be saved. */
  async #syncKey(tenantId: TenantId, documentId: string): Promise<void> {
    const { store } = this.#process.deps;
    const current = await store.get(tenantId, documentId);
    await store.release(tenantId, documentId);
    const key = current?.document.status === "rejected" ? undefined : current?.document.duplicateKey;
    if (key !== undefined) await store.claim(tenantId, key, documentId);
  }

  /** Saves what a person did, unless somebody else changed the document first. */
  async #save(tenantId: TenantId, seen: DocumentRecord, change: (current: DocumentRecord, work: Work) => { document: ProcessedDocument; work: Work; jobs?: ReturnType<typeof jobFor>[] }): Promise<ProcessedDocument> {
    try {
      const saved = await this.#process.deps.store.change(tenantId, seen.document.id, (current) => {
        if (current.document.revision !== seen.document.revision) throw new AppError("conflict", CHANGED);
        const { document, work, jobs = [] } = change(current, workSchema.parse(current.work));
        return { document: bumped(document), work, jobs };
      });
      return saved.document;
    } catch (error) {
      // What was claimed or given back for this change does not apply.
      await this.#syncKey(tenantId, seen.document.id);
      throw error;
    }
  }

  #definition({ type }: ProcessedDocument): DocumentType {
    const definition = this.#process.definitionOf(type);
    if (definition === undefined) throw new AppError("conflict", "Say first what type of document it is");
    return definition;
  }

  /** The rules, the order that it names and the duplicates are looked at again with what the person wrote. */
  async correct(tenantId: TenantId, documentId: string, corrections: readonly Correction[], by: string, revision?: number): Promise<ProcessedDocument> {
    const { deps } = this.#process;
    const { record, work } = await this.#load(tenantId, documentId);
    const { document } = record;
    // With the revision that the person saw, what two people write never gets mixed without them knowing.
    if (revision !== undefined && document.revision !== revision) throw new AppError("conflict", CHANGED);
    if (!WAITING.includes(document.status)) throw new AppError("conflict", "Only a document that waits for a person can be corrected");
    const definition = this.#definition(document);
    const policy = deps.policy(tenantId);
    const formats: Formats = {
      ...(policy.defaultCurrency === undefined ? {} : { currency: policy.defaultCurrency }),
      ...(policy.dateOrder === undefined ? {} : { date: policy.dateOrder }),
    };
    const checked = { ...(work.checked ?? {}) };
    const changes: ProcessedDocument["corrections"] = [];
    const at = deps.clock.now().toISOString();

    for (const { field, value } of corrections) {
      const spec = specOf(definition.fields, field);
      if (spec === undefined) throw new AppError("invalid_input", `This type of document has no field "${field.slice(0, 50)}"`);
      let next: unknown = value;
      if (typeof value === "string") {
        const reading = readValue(spec.kind, value, formats);
        if ("problem" in reading) throw new AppError("invalid_input", `${field}: ${reading.problem}. Write a number as 1234.56 and a date as 2026-04-03`);
        next = reading.value;
      } else if (value !== null && typeof value !== (spec.kind === "money" || spec.kind === "number" ? "number" : spec.kind === "checkbox" || spec.kind === "yesNo" ? "boolean" : "string")) {
        throw new AppError("invalid_input", `${field}: that is not a value of this field`);
      }
      const before = checked[field]?.value ?? null;
      const evidence = checked[field]?.evidence;
      // Confirming what was read keeps the place where it was.
      checked[field] = { value: next, confidence: "high", ...(before === next && evidence !== undefined ? { evidence } : {}) };
      if (before !== next) changes.push({ field, from: before, to: next, by, at });
    }
    // A row that was added by hand has all its columns, and one that was emptied goes away.
    for (const [name, spec] of Object.entries(definition.fields)) {
      if (spec.kind !== "list") continue;
      delete checked[name];
      const rows = new Set(Object.keys(checked).flatMap((key) => (key.startsWith(`${name}.`) ? [key.split(".")[1]] : [])));
      for (const row of rows) {
        const keys = Object.keys(spec.columns).map((column) => `${name}.${row}.${column}`);
        if (keys.every((key) => (checked[key]?.value ?? null) === null)) for (const key of keys) delete checked[key];
      }
    }

    const judged = await judge(deps.store, tenantId, definition, documentId, checked, work.warnings ?? []);
    const saved = await this.#save(tenantId, record, (current, state) => {
      const { duplicateKey: _k, duplicateOf: _o, derived: _d, ...rest } = current.document;
      return {
        document: { ...rest, ...judged, status: judged.duplicateOf === undefined ? "needs_review" : "duplicate", corrections: [...current.document.corrections, ...changes] },
        work: { ...state, step: "done", checked },
      };
    });
    deps.logger.info("A person corrected a document", { tenantId, documentId, by, fields: changes.map(({ field }) => field) });
    return saved;
  }

  async approve(tenantId: TenantId, documentId: string, { by, revision, anyway = false, note }: Approval): Promise<ProcessedDocument> {
    const { deps } = this.#process;
    const { record } = await this.#load(tenantId, documentId);
    const { document } = record;
    // The same button pressed twice.
    if (document.decision?.action === "approved" && (document.status === "approved" || document.status === "exported")) return document;
    if (document.status !== "needs_review" && document.status !== "duplicate") throw new AppError("conflict", "Only a document that waits for a person can be approved");
    if (document.revision !== revision) throw new AppError("conflict", CHANGED);
    const definition = this.#definition(document);
    const empty = Object.entries(definition.fields).flatMap(([name, spec]) =>
      spec.optional !== true && spec.kind !== "list" && (document.fields[name]?.value ?? null) === null ? [name] : [],
    );
    // An approved document owns its number, so another copy is seen. The first one may have given it back since.
    const owner = document.duplicateKey === undefined ? documentId : await deps.store.claim(tenantId, document.duplicateKey, documentId);
    const reasons = [
      ...(empty.length === 0 ? [] : [`These fields are empty: ${empty.join(", ")}`]),
      ...document.failedRules.map(({ message }) => message),
      ...(document.duplicateOf === undefined && owner === documentId ? [] : ["It looks like one that had arrived before"]),
    ];
    if (reasons.length > 0 && !anyway) throw new AppError("conflict", `${reasons.join(". ")}. Correct it, or approve it anyway`);

    const saved = await this.#save(tenantId, record, (current, work) => ({
      document: { ...current.document, status: "approved", decision: { action: "approved", by, at: deps.clock.now().toISOString(), ...(note === undefined ? {} : { note }) } },
      work: { ...work, step: "export" },
      jobs: [jobFor("export", documentId, work.rev)],
    }));
    deps.logger.info("A person approved a document", { tenantId, documentId, by, anyway: reasons.length > 0 });
    return saved;
  }

  async reject(tenantId: TenantId, documentId: string, { by, note }: { by: string; note?: string }): Promise<ProcessedDocument> {
    const { deps } = this.#process;
    const { record } = await this.#load(tenantId, documentId);
    if (record.document.status === "rejected") return record.document;
    if (!WAITING.includes(record.document.status)) throw new AppError("conflict", "Only a document that waits for a person can be rejected");
    const saved = await this.#save(tenantId, record, (current, work) => ({
      document: { ...current.document, status: "rejected", decision: { action: "rejected", by, at: deps.clock.now().toISOString(), ...(note === undefined ? {} : { note }) } },
      work: { ...work, step: "done" },
    }));
    // A right copy of the same invoice can arrive now and is not a repetition.
    await deps.store.release(tenantId, documentId);
    deps.logger.info("A person rejected a document", { tenantId, documentId, by });
    return saved;
  }

  /** For a document whose type was not clear, or was wrong: it is read again as that type. */
  async setType(tenantId: TenantId, documentId: string, type: string, by: string): Promise<ProcessedDocument> {
    const { deps } = this.#process;
    if (this.#process.definitionOf(type) === undefined) throw new AppError("invalid_input", "There is no such type of document");
    const { record, work } = await this.#load(tenantId, documentId);
    if (!WAITING.includes(record.document.status) || work.pages === undefined) throw new AppError("conflict", "Its type cannot be changed now");
    if (record.document.type === type && record.document.status !== "failed") return record.document;
    await deps.store.release(tenantId, documentId);
    const saved = await this.#save(tenantId, record, (current, state) => {
      const { duplicateKey: _k, duplicateOf: _o, derived: _d, ...rest } = current.document;
      const rev = state.rev + 1;
      const { raw: _r, second: _s, checked: _c, warnings: _w, failedAt: _f, ...kept } = state;
      return {
        document: { ...rest, type, status: "processing", fields: {}, failedRules: [], warnings: [] },
        work: { ...kept, rev, step: "extract" },
        jobs: [jobFor("extract", documentId, rev)],
      };
    });
    deps.logger.info("A person said the type of a document", { tenantId, documentId, type, by });
    return saved;
  }

  /** Again from the step that did not work. */
  async retry(tenantId: TenantId, documentId: string, by: string): Promise<ProcessedDocument> {
    const { record, work } = await this.#load(tenantId, documentId);
    const step = work.failedAt ?? (record.document.status === "failed" ? "read" : undefined);
    if (step === undefined) throw new AppError("conflict", "Nothing failed in this document");
    const saved = await this.#save(tenantId, record, (current, state) => {
      const rev = state.rev + 1;
      const { failedAt: _, ...kept } = state;
      return {
        document: { ...current.document, status: step === "export" ? current.document.status : "processing", warnings: [] },
        work: { ...kept, rev, step },
        jobs: [jobFor(step, documentId, rev)],
      };
    });
    this.#process.deps.logger.info("A person asked to try a document again", { tenantId, documentId, step, by });
    return saved;
  }
}
