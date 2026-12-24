import type { z } from "zod";
import { AppError, type Page, type PageRequest, type TenantId, type Timestamp } from "./common.ts";
import type { FilePart } from "./model.ts";
import type { NewJob } from "./storage.ts";

export interface FieldEvidence {
  page: number;
  /** Exact text of the document. Code checks that it is really there. */
  quote: string;
}

export interface ExtractedField<T = unknown> {
  /** null means "not in the document". Never a guess. */
  value: T | null;
  evidence?: FieldEvidence;
  /** Set by code from evidence and rules, not by the opinion of the model. */
  confidence: "high" | "review";
  issue?: string;
}

/** A new kind of document is a new definition, not a new pipeline. */
export interface DocumentDefinition<Data = unknown> {
  type: string;
  version: number;
  /** Helps to recognize the document. */
  description: string;
  schema: z.ZodType<Data>;
  /** Business checks: totals add up, dates in order, tax id valid. */
  rules: DocumentRule<Data>[];
  /** Fields that identify a duplicate: vendor + invoice number. */
  duplicateKey(data: Data): string | null;
}

export interface DocumentRule<Data = unknown> {
  id: string;
  /** Fields to mark for review when it fails. */
  fields: string[];
  check(data: Data): true | string;
}

export type DocumentStatus =
  | "received"
  | "processing"
  | "needs_review"
  | "approved"
  | "exported"
  | "rejected"
  | "duplicate"
  | "failed";

export interface ProcessedDocument {
  id: string;
  /** The conversation it arrived in. Deleting the data of that person deletes the document too. */
  conversationId?: string;
  fileName: string;
  type: string;
  status: DocumentStatus;
  fields: Record<string, ExtractedField>;
  failedRules: { id: string; message: string }[];
  /** Every human correction, kept to measure and improve the extraction. */
  corrections: { field: string; from: unknown; to: unknown; by: string; at: Timestamp }[];
  createdAt: Timestamp;
  /** Which pages of the file are this document. A file can hold several. */
  pages?: { from: number; to: number };
  /** What a person has to look at and is not about one field. Any of them stops an automatic approval. */
  warnings?: string[];
  duplicateKey?: string;
  /** The document that had the same key first. */
  duplicateOf?: string;
  /** Computed by code from the fields, such as the last day to give notice. */
  derived?: Record<string, string>;
  /** Grows with every change. A person approves the revision that they saw. */
  revision?: number;
  /** The last thing that a person decided. */
  decision?: { action: "approved" | "rejected"; by: string; at: Timestamp; note?: string };
  /** Where it was sent: the name of each sink and the id that it gave. */
  exports?: Record<string, string>;
}

export type DocumentMediaType = FilePart["mediaType"];

/** A file as it arrived. One PDF, or one or several photos of the same paper. */
export interface DocumentPart {
  name: string;
  mediaType: DocumentMediaType;
  content: Uint8Array;
}

export interface DocumentRecord {
  document: ProcessedDocument;
  /** Several documents can come from one file. */
  fileId: string;
  /** What one step of the process leaves for the next. Only the process reads it. */
  work: unknown;
}

export interface DocumentChange {
  document: ProcessedDocument;
  work: unknown;
  jobs?: NewJob[];
  /** Other documents found in the same file. An id that exists is left as it is. */
  add?: { document: ProcessedDocument; work: unknown }[];
}

/** Where documents wait between one step and the next. Everything belongs to a tenant. */
export interface DocumentStore {
  /** Saves the file, its document and the first job: all or nothing, and only once for each id. */
  receive(tenantId: TenantId, file: { fileId: string; parts: DocumentPart[] }, record: DocumentChange & { jobs: NewJob[] }): Promise<{ created: boolean; record: DocumentRecord }>;
  parts(tenantId: TenantId, fileId: string): Promise<DocumentPart[]>;
  get(tenantId: TenantId, documentId: string): Promise<DocumentRecord | null>;
  /**
   * Changes a document while nobody else can. What `change` returns is saved with its jobs and its new documents:
   * all or nothing. null changes nothing. Fails with `not_found`.
   */
  change(tenantId: TenantId, documentId: string, change: (record: DocumentRecord) => DocumentChange | null): Promise<DocumentRecord>;
  list(tenantId: TenantId, filter: { status?: DocumentStatus; type?: string }, page: PageRequest): Promise<Page<ProcessedDocument>>;
  /** The first document that asks for a key owns it. Returns the owner. */
  claim(tenantId: TenantId, key: string, documentId: string): Promise<string>;
  owner(tenantId: TenantId, key: string): Promise<string | null>;
  /** Gives back the keys of a document, such as when a person rejects it. */
  release(tenantId: TenantId, documentId: string): Promise<void>;
}

export interface DocumentSink {
  readonly name: string;
  /** Must be safe to repeat with the same key. */
  export(document: ProcessedDocument, idempotencyKey: string): Promise<{ externalId: string }>;
}

/**
 * A `DocumentSink` throws this when only a person can sort it out, such as an accounting system that does not know
 * the supplier: the document goes back to review with the message, instead of failing or being sent wrong.
 */
export class HoldForReview extends AppError {
  constructor(message: string) {
    super("conflict", message);
    this.name = "HoldForReview";
  }
}
