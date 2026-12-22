import type { Citation } from "./agent.ts";
import type { TenantId, Timestamp } from "./common.ts";

export type SourceType = "pdf" | "docx" | "markdown" | "html" | "text" | "csv" | "faq";

export interface SourceDocument {
  id: string;
  collection: string;
  title: string;
  type: SourceType;
  /** Same content, same hash: it is not processed again. */
  contentHash: string;
  /** Raised on each change. Old chunks disappear in the same transaction. */
  version: number;
  status: "queued" | "processing" | "ready" | "failed";
  error?: string;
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
  collections: readonly string[];
  /** Default 6. */
  limit?: number;
}

export interface SearchHit {
  chunk: Chunk;
  citation: Citation;
  /** 0 to 1, comparable between queries. Not a raw vector distance. */
  score: number;
}

export interface SearchResult {
  hits: SearchHit[];
  /** False when nothing passes the threshold. The agent must then say that it does not know. */
  answerable: boolean;
}

export interface KnowledgeBase {
  ingest(
    tenantId: TenantId,
    input: { collection: string; title: string; type: SourceType; content: Uint8Array; validUntil?: Timestamp },
  ): Promise<SourceDocument>;
  search(request: SearchRequest): Promise<SearchResult>;
  /** Removes the document, its chunks and its vectors. */
  remove(tenantId: TenantId, documentId: string): Promise<void>;
}
