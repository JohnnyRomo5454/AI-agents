import { createHash } from "node:crypto";
import {
  AppError,
  type Chunk,
  type Clock,
  type EmbeddingProvider,
  type Job,
  type JobWorker,
  type KnowledgeBase,
  type NewChunk,
  type ReserveBudget,
  type SearchRequest,
  type SearchResult,
  type SourceDocument,
  type SourceType,
  type Storage,
  type TenantId,
  type Timestamp,
} from "@ai-agents/contracts";
import { abortError, cleanText, costUsd, priceOf, toAppError, type Logger, type ModelPrices } from "@ai-agents/core";
import { z } from "zod";
import { toPieces } from "./chunk.ts";
import { completeQuestion } from "./follow-up.ts";
import { toCandidates, toResult, type Candidate } from "./rank.ts";
import { DEFAULT_LIMITS, type ReadLimits } from "./read/blocks.ts";
import { readInThread } from "./read/in-thread.ts";
import { tuningSchema, type SearchTuning, type Tunings } from "./tuning.ts";
import { indexedWords } from "./words.ts";

export interface KnowledgeOptions {
  storage: Storage;
  /** The first one is the model to use. The others are only for the tenants that have not changed to it yet. */
  embeddings: readonly [EmbeddingProvider, ...EmbeddingProvider[]];
  /** One for each model of `embeddings`. */
  tunings: Tunings;
  prices: ModelPrices;
  reserveBudget: ReserveBudget;
  clock: Clock;
  logger: Logger;
  limits?: Partial<ReadLimits>;
}

const INDEX = "knowledge.index";
const REINDEX = "knowledge.reindex";
/** Texts sent together to the embedding model. What is paid for is saved after each batch. */
const BATCH = 64;
/** Found by each search before joining them. */
const CANDIDATES = 30;
const DEFAULT_HITS = 6;
const MAX_HITS = 20;
const MAX_QUESTION_CHARS = 1000;
/** Low on purpose: it is what gets reserved, and then the real number replaces it. */
const CHARS_PER_TOKEN = 3;
const DEFAULT_ATTEMPTS = 5;
const TRY_AGAIN = "It could not be processed. Upload it again, and if it goes on, ask for help";

/** All of them, or it does not compile. */
const TYPES = { pdf: "pdf", docx: "docx", markdown: "markdown", html: "html", text: "text", csv: "csv", faq: "faq" } as const satisfies { [T in SourceType]: T };

const filled = (max: number) => z.string().transform(cleanText).pipe(z.string().min(1).max(max));
const inputSchema = z.object({
  collection: filled(100),
  title: filled(200),
  type: z.enum(TYPES),
  content: z.instanceof(Uint8Array),
  validUntil: z.iso.datetime({ offset: true }).optional(),
});
const indexPayload = z.object({ documentId: z.string(), version: z.int() });
const reindexPayload = z.object({ model: z.string() });

/** What the vector is made from: a piece alone does not say what document or section it belongs to. */
const embeddedText = (title: string, { headingPath, text }: Pick<Chunk, "headingPath" | "text">): string =>
  [title, headingPath, text].filter((part) => part !== "").join("\n");

const sha256 = (...parts: (string | Uint8Array)[]): string => parts.reduce((hash, part) => hash.update(part), createHash("sha256")).digest("hex");

export class Knowledge implements KnowledgeBase {
  readonly #options: KnowledgeOptions;
  readonly #limits: ReadLimits;

  constructor(options: KnowledgeOptions) {
    this.#options = options;
    this.#limits = { ...DEFAULT_LIMITS, ...options.limits };
    // A missing price or number shows when the program starts, not with the first customer.
    for (const { model } of options.embeddings) {
      priceOf(options.prices, model);
      this.#tuningOf(model);
    }
  }

  /** The jobs that read and index what arrives. */
  handleJobs(worker: JobWorker): void {
    worker.on(INDEX, (job, signal) => this.#index(job, signal));
    worker.on(REINDEX, (job, signal) => this.#reindex(job, signal));
  }

  async ingest(
    tenantId: TenantId,
    input: { collection: string; title: string; type: SourceType; content: Uint8Array; validUntil?: Timestamp },
  ): Promise<SourceDocument> {
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success) throw new AppError("invalid_input", `The document is not valid. ${z.prettifyError(parsed.error)}`);
    const { collection, title, type, content, validUntil } = parsed.data;
    if (content.length === 0) throw new AppError("invalid_input", "The file is empty");
    if (content.length > this.#limits.maxBytes) throw new AppError("invalid_input", `The file has ${content.length} bytes, and the most is ${this.#limits.maxBytes}`);

    return this.#options.storage.forTenant(tenantId, async ({ knowledge, jobs }) => {
      const { document, created } = await knowledge.add({
        collection,
        title,
        type,
        content,
        contentHash: sha256(type, "\0", content),
        ...(validUntil === undefined ? {} : { validUntil: new Date(validUntil).toISOString() }),
      });
      if (created) await jobs.enqueue(indexJob(document.id, document.version));
      return document;
    });
  }

  async remove(tenantId: TenantId, documentId: string): Promise<void> {
    await this.#options.storage.forTenant(tenantId, ({ knowledge }) => knowledge.remove(documentId));
  }

  /** Prepares the vectors of the new model while the old one answers, and changes at the end. Safe to repeat. */
  async changeModel(tenantId: TenantId): Promise<void> {
    const { model } = this.#options.embeddings[0];
    await this.#options.storage.forTenant(tenantId, ({ jobs }) =>
      jobs.enqueue({ type: REINDEX, payload: { model } satisfies z.infer<typeof reindexPayload>, concurrencyKey: REINDEX }),
    );
  }

  async search(request: SearchRequest): Promise<SearchResult> {
    const limit = request.limit ?? DEFAULT_HITS;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_HITS) throw new AppError("invalid_input", `The limit goes from 1 to ${MAX_HITS}`);
    const { candidates, tuning } = await this.findCandidates(request);
    const result = toResult(candidates, { tuning, limit });
    for (const { citation, contradictedBy } of result.hits) {
      if (contradictedBy === undefined) continue;
      this.#options.logger
        .child("knowledge", { tenantId: request.tenantId })
        .warn("Two documents say different things. The most recent one is used", { old: citation.documentId, recent: contradictedBy.documentId });
    }
    return result;
  }

  /** Everything that both searches found, before deciding if it is good enough. To measure and adjust the search. */
  async findCandidates({ tenantId, query, context = [], collections }: Omit<SearchRequest, "limit">): Promise<{ candidates: Candidate[]; tuning: SearchTuning }> {
    const question = completeQuestion(cleanText(query).slice(0, MAX_QUESTION_CHARS), context.map((text) => cleanText(text).slice(0, MAX_QUESTION_CHARS)));
    if (question.text === "") throw new AppError("invalid_input", "The question is empty");
    const provider = await this.#activeProvider(tenantId);
    const tuning = this.#tuningOf(provider.model);
    if (collections.length === 0) return { candidates: [], tuning };

    const { vectors, costUsd: cost } = await this.#embed(tenantId, provider, [question.text], "query");
    const [vector = []] = vectors;
    const { model } = provider;
    const matches = await this.#options.storage.forTenant(tenantId, async ({ knowledge, costs }) => {
      await costs.add(this.#costEntry(provider, cost));
      return knowledge.search({ collections, model, vector, words: question.words, limit: CANDIDATES });
    });
    return { candidates: toCandidates(matches, question.words), tuning };
  }

  #tuningOf(model: string): SearchTuning {
    const parsed = tuningSchema.safeParse(this.#options.tunings[model]);
    if (!parsed.success) throw new AppError("invalid_input", `The search is not adjusted for the model "${model}". ${z.prettifyError(parsed.error)}`);
    return parsed.data;
  }

  async #activeProvider(tenantId: TenantId): Promise<EmbeddingProvider> {
    const { storage, embeddings } = this.#options;
    const model = await storage.forTenant(tenantId, ({ knowledge }) => knowledge.activeModel(embeddings[0].model));
    return this.#providerOf(model);
  }

  #providerOf(model: string): EmbeddingProvider {
    const provider = this.#options.embeddings.find((one) => one.model === model);
    if (provider === undefined) throw new AppError("not_supported", `The embedding model "${model}" is still in use and is not configured`);
    return provider;
  }

  // ---------------------------------------------------------------- jobs

  async #index(job: Job, signal: AbortSignal): Promise<void> {
    const { tenantId } = job;
    const { documentId, version } = indexPayload.parse(job.payload);
    const { storage } = this.#options;
    const logger = this.#options.logger.child("knowledge", { tenantId, documentId, version });
    const fail = (message: string): Promise<void> => storage.forTenant(tenantId, ({ knowledge }) => knowledge.fail(documentId, version, message));

    const opened = await storage.forTenant(tenantId, ({ knowledge }) => knowledge.open(documentId, version));
    if (opened === null) return logger.info("Nothing to index: it was already done, removed or replaced");
    const { document, content } = opened;
    try {
      // After a cut, what was already read and paid for is still there.
      if (opened.chunks === 0) {
        const problem = await this.#read(tenantId, document, content, signal);
        if (problem !== undefined) {
          logger.warn("The document could not be read", { problem });
          return await fail(problem);
        }
      }
      for (;;) {
        const provider = await this.#activeProvider(tenantId);
        await this.#fillVectors(tenantId, provider, { documentId, version }, signal);
        // Not yet when the model of the tenant changed in the meantime.
        if (await storage.forTenant(tenantId, ({ knowledge }) => knowledge.publish(documentId, version))) break;
      }
      logger.info("Document indexed");
    } catch (error) {
      const { code, retryable } = toAppError(error);
      if (code === "budget_exceeded") return this.#continueTomorrow(job, logger);
      // Stopped from outside, another worker may have it already: only the last attempt is the end.
      const isLast = job.attempt >= (job.maxAttempts ?? DEFAULT_ATTEMPTS) || (!retryable && !signal.aborted);
      if (isLast) await fail(TRY_AGAIN);
      throw error;
    }
  }

  /** Returns what is wrong with the file, for the person who uploaded it. */
  async #read(tenantId: TenantId, { id, version, type, title }: SourceDocument, content: Uint8Array, signal: AbortSignal): Promise<string | undefined> {
    let read: Awaited<ReturnType<typeof readInThread>>;
    try {
      read = await readInThread(type, content, this.#limits, signal);
    } catch (error) {
      const { code, message } = toAppError(error);
      if (code !== "invalid_input") throw error;
      return message;
    }
    const chunks = toPieces(read.blocks).map(
      (piece): NewChunk => ({ ...piece, textHash: sha256(embeddedText(title, piece)), words: indexedWords(embeddedText(title, piece)) }),
    );
    await this.#options.storage.forTenant(tenantId, ({ knowledge }) => knowledge.saveChunks(id, version, chunks, read.warnings));
    return undefined;
  }

  async #reindex(job: Job, signal: AbortSignal): Promise<void> {
    const { tenantId } = job;
    const { storage } = this.#options;
    const logger = this.#options.logger.child("knowledge", { tenantId });
    const provider = this.#providerOf(reindexPayload.parse(job.payload).model);
    try {
      do await this.#fillVectors(tenantId, provider, "live", signal);
      while (!(await storage.forTenant(tenantId, ({ knowledge }) => knowledge.activate(provider.model))));
      logger.info("Embedding model changed", { model: provider.model });
    } catch (error) {
      if (toAppError(error).code !== "budget_exceeded") throw error;
      await this.#continueTomorrow(job, logger);
    }
  }

  async #continueTomorrow(job: Job, logger: Logger): Promise<void> {
    const { clock, storage } = this.#options;
    const day = new Date(clock.now());
    day.setUTCHours(24, 1, 0, 0);
    logger.warn("The daily budget is used up: the rest will be indexed tomorrow");
    const { type, payload, concurrencyKey } = job;
    await storage.forTenant(job.tenantId, ({ jobs }) =>
      jobs.enqueue({ type, payload, runAt: day.toISOString(), ...(concurrencyKey === undefined ? {} : { concurrencyKey }) }),
    );
  }

  // ---------------------------------------------------------------- vectors

  async #fillVectors(tenantId: TenantId, provider: EmbeddingProvider, of: { documentId: string; version: number } | "live", signal: AbortSignal): Promise<void> {
    const { storage } = this.#options;
    for (;;) {
      if (signal.aborted) throw abortError(signal);
      const texts = await storage.forTenant(tenantId, async ({ knowledge }) => {
        const chunks = await knowledge.withoutVector(provider.model, of, BATCH);
        const titles = new Map<string, string>();
        for (const id of new Set(chunks.map(({ documentId }) => documentId))) titles.set(id, (await knowledge.get(id))?.title ?? "");
        return chunks.map((chunk) => ({ chunkId: chunk.id, text: embeddedText(titles.get(chunk.documentId) ?? "", chunk) }));
      });
      if (texts.length === 0) return;
      const { vectors, costUsd: cost } = await this.#embed(tenantId, provider, texts.map(({ text }) => text), "document");
      await storage.forTenant(tenantId, async ({ knowledge, costs }) => {
        await knowledge.saveVectors(provider.model, texts.map(({ chunkId }, index) => ({ chunkId, vector: vectors[index] ?? [] })));
        await costs.add(this.#costEntry(provider, cost));
      });
    }
  }

  /** The only place that pays. The estimate is reserved before, and the real cost replaces it. */
  async #embed(tenantId: TenantId, provider: EmbeddingProvider, texts: readonly string[], purpose: "document" | "query"): Promise<{ vectors: number[][]; costUsd: number }> {
    const price = priceOf(this.#options.prices, provider.model);
    const costOf = (inputTokens: number): number => costUsd({ inputTokens, outputTokens: 0, cachedInputTokens: 0 }, price);
    const estimate = costOf(texts.reduce((total, text) => total + Math.ceil(text.length / CHARS_PER_TOKEN), 0));
    const reservation = await this.#options.reserveBudget(tenantId, estimate);
    if (reservation === null) throw new AppError("budget_exceeded", "The daily budget of the tenant is used up");
    let cost = 0;
    try {
      const { vectors, inputTokens } = await provider.embed(texts, purpose);
      cost = costOf(inputTokens);
      const isComplete = vectors.length === texts.length && vectors.every((vector) => vector.length === provider.dimensions && vector.every(Number.isFinite));
      if (!isComplete) throw new AppError("unavailable", `The model "${provider.model}" gave incomplete vectors`);
      return { vectors, costUsd: cost };
    } finally {
      await reservation.settle(cost);
    }
  }

  #costEntry({ name, model }: EmbeddingProvider, cost: number) {
    return { kind: "embedding", provider: name, model, costUsd: cost, at: this.#options.clock.now().toISOString() } as const;
  }
}

/** The versions of a document go one at a time and in order. */
const indexJob = (documentId: string, version: number) => ({
  type: INDEX,
  payload: { documentId, version } satisfies z.infer<typeof indexPayload>,
  concurrencyKey: `knowledge:${documentId}`,
  dedupeKey: `knowledge:${documentId}:${version}`,
});
