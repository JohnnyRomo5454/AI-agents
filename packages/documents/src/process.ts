/*
 * The process: receive, read, classify, extract, check, decide, export. Each step after receiving is a job of the
 * queue that saves its result with the next job, all or nothing, so a process that dies goes on where it was.
 */
import {
  AppError,
  HoldForReview,
  type Clock,
  type CostEntry,
  type DocumentPart,
  type DocumentRecord,
  type DocumentSink,
  type DocumentStore,
  type Job,
  type JobWorker,
  type ProcessedDocument,
  type TenantId,
} from "@ai-agents/contracts";
import { toAppError, type Logger } from "@ai-agents/core";
import { checkFields, warningsOf } from "./check.ts";
import type { DocumentType } from "./definition.ts";
import { DEFAULT_LIMITS, fileIdOf, toParts, type ReceiveLimits } from "./detect.ts";
import { judge } from "./judge.ts";
import { ask, classification, classifyRequest, extraction, extractRequest, type ModelDeps, type Source } from "./model.ts";
import { askedByPolicy, hasDoubt, type DocumentPolicy } from "./policy.ts";
import { readFile } from "./read/index.ts";
import { bumped, jobFor, jobType, payloadSchema, STEPS, workSchema, type Step, type Work } from "./state.ts";

export interface DocumentProcessDeps extends ModelDeps {
  definitions: readonly DocumentType[];
  store: DocumentStore;
  policy: (tenantId: TenantId) => DocumentPolicy;
  /** Where the approved documents of a business go. */
  sinks: (tenantId: TenantId) => readonly DocumentSink[];
  addCost?: (tenantId: TenantId, entry: CostEntry) => Promise<void>;
  /** Signs of somebody trying to give orders in a text, such as the guards of the agents give. */
  signalsIn?: (text: string) => string[];
  clock: Clock;
  logger: Logger;
  limits?: Partial<ReceiveLimits>;
}

export interface Received {
  /** false: this file had already arrived, and this is what became of it. */
  created: boolean;
  document: ProcessedDocument;
}

/** What a step changes. `next` is what comes after; "done" waits for a person, or for nothing. */
interface Outcome {
  document?: Partial<ProcessedDocument>;
  work?: Partial<Work>;
  next: Step | "done";
  add?: { document: ProcessedDocument; work: Work; next: Step | "done" }[];
}

const UNREADABLE_ANSWER = "The model did not give an answer that can be read";

export class DocumentProcess {
  readonly deps: DocumentProcessDeps;
  readonly limits: ReceiveLimits;

  constructor(deps: DocumentProcessDeps) {
    this.deps = deps;
    this.limits = { ...DEFAULT_LIMITS, ...deps.limits };
  }

  definitionOf(type: string): DocumentType | undefined {
    return this.deps.definitions.find((definition) => definition.type === type);
  }

  /** Takes a file in. The same file again changes nothing and gives the same document. */
  async receive(tenantId: TenantId, input: { files: readonly { name: string; content: Uint8Array }[]; conversationId?: string }): Promise<Received> {
    const { store, clock, logger } = this.deps;
    const parts = toParts(input.files, this.limits);
    const fileId = fileIdOf(parts, input.conversationId);
    const document: ProcessedDocument = {
      id: `doc_${fileId}`,
      ...(input.conversationId === undefined ? {} : { conversationId: input.conversationId }),
      fileName: (parts[0] as DocumentPart).name,
      type: "unknown",
      status: "received",
      fields: {},
      failedRules: [],
      corrections: [],
      warnings: [],
      createdAt: clock.now().toISOString(),
      revision: 1,
    };
    const work: Work = { step: "read", rev: 0 };
    const { created, record } = await store.receive(tenantId, { fileId, parts }, { document, work, jobs: [jobFor("read", document.id, 0)] });
    logger.info(created ? "A document arrived" : "A document that had arrived came again", { tenantId, documentId: record.document.id });
    return { created, document: record.document };
  }

  /** Gives the worker the steps of the process. */
  handleJobs(worker: JobWorker): void {
    for (const step of STEPS) worker.on(jobType(step), (job, signal) => this.#run(step, job, signal));
  }

  async #run(step: Step, job: Job, signal: AbortSignal): Promise<void> {
    const { store, logger } = this.deps;
    const { tenantId } = job;
    const { documentId, rev } = payloadSchema.parse(job.payload);
    const record = await store.get(tenantId, documentId);
    if (record === null) return;
    const work = workSchema.parse(record.work);
    // Done already, or started again since this job was made.
    if (work.step !== step || work.rev !== rev) return;

    const isLast = job.attempt >= (job.maxAttempts ?? 1);
    try {
      const outcome = await this.#step(step, tenantId, record, work, signal, isLast);
      if (outcome === "wait_for_budget") return await this.#continueTomorrow(tenantId, documentId, step, rev);
      await this.#save(tenantId, documentId, step, rev, outcome);
    } catch (error) {
      const failure = toAppError(error);
      // A worker that stops gives the job to another one.
      const isStopping = signal.aborted && failure.code !== "timeout";
      if (!isStopping && (isLast || !failure.retryable)) await this.#giveUp(tenantId, documentId, step, rev);
      logger.error("A step of a document failed", { tenantId, documentId, step, attempt: job.attempt, error: failure });
      throw error;
    }
  }

  #step(step: Step, tenantId: TenantId, record: DocumentRecord, work: Work, signal: AbortSignal, isLast: boolean): Promise<Outcome | "wait_for_budget"> {
    if (step === "read") return this.#read(tenantId, record, signal);
    if (step === "classify") return this.#classify(tenantId, record, work, signal, isLast);
    if (step === "extract") return this.#extract(tenantId, record, work, signal, isLast);
    if (step === "check") return this.#check(tenantId, record, work);
    if (step === "decide") return Promise.resolve(this.#decide(tenantId, record));
    return this.#export(tenantId, record, work.rev);
  }

  async #read(tenantId: TenantId, { fileId }: DocumentRecord, signal: AbortSignal): Promise<Outcome> {
    const parts = await this.deps.store.parts(tenantId, fileId);
    let pages;
    try {
      pages = await readFile(parts, this.limits, signal);
    } catch (error) {
      // The file has a problem, and reading it again gives the same.
      if (!(error instanceof AppError) || error.code !== "invalid_input") throw error;
      return { document: { status: "failed", warnings: [error.message] }, next: "done" };
    }
    return { document: { status: "processing" }, work: { pages }, next: "classify" };
  }

  async #source(tenantId: TenantId, { fileId }: DocumentRecord, work: Work): Promise<Source> {
    const pages = work.pages ?? [];
    return { parts: await this.deps.store.parts(tenantId, fileId), pages, range: work.range ?? { from: 1, to: pages.length } };
  }

  async #pay<T>(tenantId: TenantId, request: Parameters<typeof ask>[2], options: Parameters<typeof ask<T>>[3]) {
    const paid = await ask<T>(this.deps, tenantId, request, options);
    if (paid !== null) {
      await this.deps.addCost?.(tenantId, { kind: "model", provider: this.deps.model.name, model: paid.model, costUsd: paid.costUsd, at: this.deps.clock.now().toISOString() });
    }
    return paid;
  }

  async #classify(tenantId: TenantId, record: DocumentRecord, work: Work, signal: AbortSignal, isLast: boolean): Promise<Outcome | "wait_for_budget"> {
    const source = await this.#source(tenantId, record, work);
    const count = source.pages.length;
    const paid = await this.#pay(tenantId, classifyRequest(this.deps.definitions, source), { pages: count, schema: classification, signal });
    if (paid === null) return "wait_for_budget";
    if (paid.answer === undefined && !isLast) throw new AppError("unavailable", UNREADABLE_ANSWER);

    const found = [...(paid.answer?.documents ?? [])].sort((a, b) => a.from - b.from);
    // Every page belongs to one document: a gap or an overlap would lose or repeat a part of the file.
    const covers = found.length > 0 && found.every(({ from, to }, index) => to >= from && from === (found[index - 1]?.to ?? 0) + 1) && found.at(-1)?.to === count;
    const segments = covers ? found : [{ type: "unknown", from: 1, to: count }];
    const doubt = covers ? "It is not a kind of document that is known. Say which one it is, or reject it" : "It is not clear what the file holds: say the type, or send each document apart";

    const [first, ...others] = segments.map(({ type, from, to }) => {
      const known = this.definitionOf(type) !== undefined;
      return {
        document: { type: known ? type : "unknown", pages: { from, to }, status: known ? ("processing" as const) : ("needs_review" as const), warnings: known ? [] : [doubt] },
        work: { range: { from, to } },
        next: known ? ("extract" as const) : ("done" as const),
      };
    });
    if (first === undefined) throw new AppError("internal", "A file without documents");
    return {
      ...first,
      add: others.map((other, index) => ({
        document: { ...record.document, ...other.document, id: `${record.document.id}-${index + 2}`, revision: 1 },
        work: { step: other.next, rev: 0, pages: [...source.pages], ...other.work },
        next: other.next,
      })),
    };
  }

  async #extract(tenantId: TenantId, record: DocumentRecord, work: Work, signal: AbortSignal, isLast: boolean): Promise<Outcome | "wait_for_budget"> {
    const definition = this.definitionOf(record.document.type);
    if (definition === undefined) throw new AppError("not_found", "There is no definition of this type of document");
    const source = await this.#source(tenantId, record, work);
    const own = source.pages.slice(source.range.from - 1, source.range.to);
    const pages = own.length;
    const read = async (picture: boolean) => this.#pay(tenantId, extractRequest(definition, source, picture), { pages, schema: extraction, signal });

    const first = await read(own.some(({ kind }) => kind === "scan"));
    if (first === null) return "wait_for_budget";
    // The text of a scan was made by a program, so the picture is read on its own and compared with it.
    const second = own.some(({ kind }) => kind === "ocr") ? await read(true) : undefined;
    if (second === null) return "wait_for_budget";
    if (first.answer === undefined || (second !== undefined && second.answer === undefined)) {
      if (!isLast) throw new AppError("unavailable", UNREADABLE_ANSWER);
      return { document: { status: "needs_review", warnings: [UNREADABLE_ANSWER] }, work: { checked: {}, warnings: [UNREADABLE_ANSWER] }, next: "done" };
    }
    return { work: { raw: first.answer, ...(second?.answer === undefined ? {} : { second: second.answer }) }, next: "check" };
  }

  async #check(tenantId: TenantId, record: DocumentRecord, work: Work): Promise<Outcome> {
    const definition = this.definitionOf(record.document.type);
    if (definition === undefined || work.raw === undefined) throw new AppError("internal", "There is nothing to check");
    const pages = work.pages ?? [];
    const range = work.range ?? { from: 1, to: pages.length };
    const source = { pages, range };
    const checked = checkFields({
      ...source,
      parts: [],
      definition,
      raw: work.raw,
      ...(work.second === undefined ? {} : { second: work.second }),
      policy: this.deps.policy(tenantId),
    });
    const warnings = warningsOf(definition, source, this.deps.signalsIn);
    const judged = await judge(this.deps.store, tenantId, definition, record.document.id, checked, warnings);
    return { document: judged, work: { checked, warnings }, next: "decide" };
  }

  #decide(tenantId: TenantId, { document }: DocumentRecord): Outcome {
    const definition = this.definitionOf(document.type);
    if (definition === undefined) throw new AppError("not_found", "There is no definition of this type of document");
    if (document.duplicateOf !== undefined) return { document: { status: "duplicate" }, next: "done" };
    if (hasDoubt(document)) return { document: { status: "needs_review" }, next: "done" };
    const asked = askedByPolicy(this.deps.policy(tenantId), definition, document.fields);
    if (asked !== undefined) return { document: { status: "needs_review", warnings: [asked] }, next: "done" };
    return { document: { status: "approved" }, next: "export" };
  }

  /** Safe to repeat: every sink gets the same key each time, so a process that dies here does not send twice. */
  async #export(tenantId: TenantId, { document }: DocumentRecord, rev: number): Promise<Outcome> {
    const sinks = this.deps.sinks(tenantId);
    // With nowhere to send it, it stays approved: "exported" would not be true.
    if (document.status !== "approved" || sinks.length === 0) return { next: "done" };
    const exports: Record<string, string> = { ...document.exports };
    for (const sink of sinks) {
      try {
        exports[sink.name] ??= (await sink.export(document, `${tenantId}/${document.id}`)).externalId;
      } catch (error) {
        if (!(error instanceof HoldForReview)) throw error;
        // Back to a person, with what was already sent remembered. A new revision, so that approving it again sends it again.
        return { document: { status: "needs_review", exports, warnings: [...(document.warnings ?? []), error.message] }, work: { rev: rev + 1 }, next: "done" };
      }
    }
    return { document: { status: "exported", exports }, next: "done" };
  }

  async #save(tenantId: TenantId, documentId: string, step: Step, rev: number, outcome: Outcome): Promise<void> {
    await this.deps.store.change(tenantId, documentId, (current) => {
      const work = workSchema.parse(current.work);
      if (work.step !== step || work.rev !== rev) return null;
      const { document = {}, work: changes = {}, next, add = [] } = outcome;
      const { failedAt: _, ...kept } = work;
      return {
        document: bumped({ ...current.document, ...document }),
        work: { ...kept, ...changes, step: next },
        jobs: [...(next === "done" ? [] : [jobFor(next, documentId, rev)]), ...add.flatMap((other) => (other.next === "done" ? [] : [jobFor(other.next, other.document.id, 0)]))],
        add: add.map((other) => ({ document: other.document, work: other.work })),
      };
    });
  }

  /** The budget of the day is used up: the document waits, and nothing is lost. */
  async #continueTomorrow(tenantId: TenantId, documentId: string, step: Step, rev: number): Promise<void> {
    const { store, clock, logger } = this.deps;
    const day = new Date(clock.now());
    day.setUTCHours(24, 1, 0, 0);
    logger.warn("The daily budget is used up: the document goes on tomorrow", { tenantId, documentId });
    await store.change(tenantId, documentId, ({ document, work }) => ({ document, work, jobs: [jobFor(step, documentId, rev, { at: day.toISOString(), why: "budget" })] }));
  }

  /** A person has to know: the document says it, and it can be tried again from the same step. */
  async #giveUp(tenantId: TenantId, documentId: string, step: Step, rev: number): Promise<void> {
    await this.deps.store.change(tenantId, documentId, (current) => {
      const work = workSchema.parse(current.work);
      if (work.step !== step || work.rev !== rev) return null;
      const message = step === "export" ? "It could not be sent. Try again" : "It could not be processed. Try again, or send it again";
      return {
        // What was approved stays approved: only sending it failed.
        document: bumped({ ...current.document, status: step === "export" ? current.document.status : "failed", warnings: [...(current.document.warnings ?? []), message] }),
        work: { ...work, step: "done", failedAt: step },
      };
    });
  }
}
