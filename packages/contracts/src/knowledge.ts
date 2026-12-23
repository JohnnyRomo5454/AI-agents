import type { Citation } from "./agent.ts";
import type { Page, PageRequest, TenantId, Timestamp } from "./common.ts";

export type SourceType = "pdf" | "docx" | "markdown" | "html" | "text" | "csv" | "faq";

/** The same title in the same collection is the same document: uploading it again is a new version. */
export interface SourceDocument {
  id: string;
  collection: string;
  title: string;
  type: SourceType;
  /** Same content, same hash: it is not processed again. */
  contentHash: string;
  /** Raised on each change. Old chunks disappear in the same transaction. */
  version: number;
  /** The one that answers now. It stays while a newer one is processed, or when that one fails. Absent: none yet. */
  liveVersion?: number;
  status: "queued" | "processing" | "ready" | "failed";
  /** Why it failed, for the person who uploaded it. */
  error?: string;
  /** It was read, but not everything: "Pages 2 and 5 are images without text". */
  warnings?: string[];
  /** When its content changed. Of two documents that say different things, the latest one is right. */
  updatedAt: Timestamp;
  /** After this date it is no longer used: prices, promotions. */
  validUntil?: Timestamp;
}

export interface Chunk {
  id: string;
  documentId: string;
  documentVersion: number;
  text: string;
  /** "Refund policy > Exceptions". Indexed together with the text. */
  headingPath: string;
  locator: string;
  position: number;
}

export interface SearchRequest {
  tenantId: TenantId;
  query: string;
  /** What the person asked before, oldest first. It completes questions such as "and on Sundays?". */
  context?: readonly string[];
  collections: readonly string[];
  /** Default 6. */
  limit?: number;
}

export interface SearchHit {
  chunk: Chunk;
  citation: Citation;
  /** 0 to 1, comparable between queries. Not a raw vector distance. */
  score: number;
  /** A more recent document says something else about the same thing. Do not answer with this one. */
  contradictedBy?: { documentId: string; title: string; updatedAt: Timestamp };
}

export interface SearchResult {
  hits: SearchHit[];
  /** False when nothing passes the threshold. The agent must then say that it does not know. */
  answerable: boolean;
}

export interface KnowledgeBase {
  /** Saves it and returns at once. A job reads it, and until it ends the previous version answers. */
  ingest(
    tenantId: TenantId,
    input: { collection: string; title: string; type: SourceType; content: Uint8Array; validUntil?: Timestamp },
  ): Promise<SourceDocument>;
  search(request: SearchRequest): Promise<SearchResult>;
  /** Removes the document, its chunks and its vectors. */
  remove(tenantId: TenantId, documentId: string): Promise<void>;
}

/** What the search needs from the storage. It knows nothing about formats, models or scores. */
export interface KnowledgeStore {
  /** `created: false` when that content is already here, or on its way. Its expiry date is updated anyway. */
  add(
    input: Pick<SourceDocument, "collection" | "title" | "type" | "contentHash" | "validUntil"> & { content: Uint8Array },
  ): Promise<{ document: SourceDocument; created: boolean }>;
  get(documentId: string): Promise<SourceDocument | null>;
  list(filter: { collection?: string }, page: PageRequest): Promise<Page<SourceDocument>>;
  remove(documentId: string): Promise<void>;

  /** Starts to process a version. null when there is nothing to do: it ended, a newer one arrived or it was removed. */
  open(documentId: string, version: number): Promise<{ document: SourceDocument; content: Uint8Array; chunks: number } | null>;
  /** Saves what was read, without publishing it. Nothing happens when it was already saved. */
  saveChunks(documentId: string, version: number, chunks: readonly NewChunk[], warnings: readonly string[]): Promise<void>;
  /** The previous version goes on answering. */
  fail(documentId: string, version: number, error: string): Promise<void>;
  /** Makes it answer, and deletes the previous one, in one step. False when it still lacks vectors of the active model. */
  publish(documentId: string, version: number): Promise<boolean>;

  /** Chunks without a vector of this model: of one version, or of everything that answers now. Copies the vectors of equal texts first. */
  withoutVector(model: string, of: { documentId: string; version: number } | "live", limit: number): Promise<Chunk[]>;
  saveVectors(model: string, vectors: readonly { chunkId: string; vector: readonly number[] }[]): Promise<void>;
  /** The model whose vectors answer. The first time, it is `first`. */
  activeModel(first: string): Promise<string>;
  /** Changes it and deletes the vectors of the others, in one step. False when something that answers still lacks its vector. */
  activate(model: string): Promise<boolean>;

  search(query: ChunkQuery): Promise<ChunkMatch[]>;
}

export interface NewChunk extends Pick<Chunk, "text" | "headingPath" | "locator"> {
  /** Of the text that the vector is made from. */
  textHash: string;
  /** What the full text search reads, already without accents. */
  words: string;
}

export interface ChunkQuery {
  collections: readonly string[];
  model: string;
  vector: readonly number[];
  /** Without accents. A word weighs more when fewer chunks have it. */
  words: readonly { word: string; weight: number }[];
  /** How many of each search. */
  limit: number;
}

export interface ChunkMatch {
  chunk: Chunk;
  title: string;
  updatedAt: Timestamp;
  /** Cosine similarity with the question. */
  similarity: number;
  /** 0 to 1: how much of the weight of the words it has. */
  coverage: number;
  /** Position in each search, from 1. Absent when that search did not find it. */
  vectorRank?: number;
  wordRank?: number;
}
