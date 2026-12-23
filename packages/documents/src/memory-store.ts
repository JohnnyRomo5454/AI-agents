/* The store in memory, with its queue, for the demo and the score. It passes the same tests as the one in Postgres. */
import {
  AppError,
  type Clock,
  type DocumentChange,
  type DocumentPart,
  type DocumentRecord,
  type DocumentStore,
  type Job,
  type JobWorker,
  type NewJob,
  type ProcessedDocument,
  type TenantId,
} from "@ai-agents/contracts";

interface Tenant {
  files: Map<string, DocumentPart[]>;
  records: Map<string, DocumentRecord>;
  keys: Map<string, string>;
}

type Handler = (job: Job, signal: AbortSignal) => Promise<void>;

export class MemoryDocumentStore implements DocumentStore, JobWorker {
  readonly #tenants = new Map<TenantId, Tenant>();
  readonly #jobs: (Job & { done?: boolean })[] = [];
  readonly #handlers = new Map<string, Handler>();
  readonly #clock: Clock;
  #count = 0;

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  #tenant(tenantId: TenantId): Tenant {
    const tenant = this.#tenants.get(tenantId) ?? { files: new Map(), records: new Map(), keys: new Map() };
    this.#tenants.set(tenantId, tenant);
    return tenant;
  }

  #enqueue(tenantId: TenantId, job: NewJob): void {
    if (job.dedupeKey !== undefined && this.#jobs.some((other) => other.tenantId === tenantId && other.dedupeKey === job.dedupeKey)) return;
    this.#jobs.push({ ...structuredClone(job), id: `job_${++this.#count}`, tenantId, attempt: 0 });
  }

  receive: DocumentStore["receive"] = async (tenantId, { fileId, parts }, { document, work, jobs }) => {
    const tenant = this.#tenant(tenantId);
    if (!tenant.files.has(fileId)) tenant.files.set(fileId, structuredClone(parts));
    const created = !tenant.records.has(document.id);
    if (created) {
      tenant.records.set(document.id, structuredClone({ document, work, fileId }));
      for (const job of jobs) this.#enqueue(tenantId, job);
    }
    return { created, record: structuredClone(tenant.records.get(document.id) as DocumentRecord) };
  };

  parts: DocumentStore["parts"] = async (tenantId, fileId) => structuredClone(this.#tenant(tenantId).files.get(fileId) ?? []);

  get: DocumentStore["get"] = async (tenantId, documentId) => structuredClone(this.#tenant(tenantId).records.get(documentId) ?? null);

  change: DocumentStore["change"] = async (tenantId, documentId, change) => {
    const tenant = this.#tenant(tenantId);
    const record = tenant.records.get(documentId);
    if (record === undefined) throw new AppError("not_found", "There is no such document");
    const next: DocumentChange | null = change(structuredClone(record));
    if (next !== null) {
      const { conversationId, createdAt } = record.document;
      const owner = conversationId === undefined ? {} : { conversationId };
      tenant.records.set(documentId, structuredClone({ fileId: record.fileId, work: next.work, document: { ...next.document, id: documentId, createdAt, ...owner } }));
      for (const { document, work } of next.add ?? []) {
        if (!tenant.records.has(document.id)) tenant.records.set(document.id, structuredClone({ fileId: record.fileId, work, document: { ...document, ...owner } }));
      }
      for (const job of next.jobs ?? []) this.#enqueue(tenantId, job);
    }
    return structuredClone(tenant.records.get(documentId) as DocumentRecord);
  };

  list: DocumentStore["list"] = async (tenantId, { status, type }, { limit = 50, cursor }) => {
    const all = [...this.#tenant(tenantId).records.values()]
      .map(({ document }) => document)
      .filter((document: ProcessedDocument) => (status === undefined || document.status === status) && (type === undefined || document.type === type))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    const from = cursor === undefined ? 0 : Number(cursor);
    return { items: structuredClone(all.slice(from, from + limit)), ...(all.length > from + limit ? { nextCursor: String(from + limit) } : {}) };
  };

  claim: DocumentStore["claim"] = async (tenantId, key, documentId) => {
    const { keys } = this.#tenant(tenantId);
    const owner = keys.get(key) ?? documentId;
    keys.set(key, owner);
    return owner;
  };

  owner: DocumentStore["owner"] = async (tenantId, key) => this.#tenant(tenantId).keys.get(key) ?? null;

  release: DocumentStore["release"] = async (tenantId, documentId) => {
    const { keys } = this.#tenant(tenantId);
    for (const [key, owner] of keys) if (owner === documentId) keys.delete(key);
  };

  on(type: string, handler: Handler): void {
    this.#handlers.set(type, handler);
  }

  start(): void {
    throw new AppError("internal", "The queue in memory runs with drain()");
  }

  async stop(): Promise<void> {}

  /** Runs every job that is due, with its retries, until nothing is left. */
  async drain(): Promise<void> {
    for (;;) {
      const now = this.#clock.now().toISOString();
      const job = this.#jobs.find((one) => one.done !== true && (one.runAt === undefined || one.runAt <= now));
      if (job === undefined) return;
      const handler = this.#handlers.get(job.type);
      job.attempt += 1;
      try {
        await handler?.(job, new AbortController().signal);
        job.done = true;
      } catch {
        // The handler already wrote what happened.
        job.done = job.attempt >= (job.maxAttempts ?? 5);
      }
    }
  }
}
