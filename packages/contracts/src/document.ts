import type { z } from "zod";
import type { Timestamp } from "./common.ts";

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
}

export interface DocumentSink {
  readonly name: string;
  /** Must be safe to repeat with the same key. */
  export(document: ProcessedDocument, idempotencyKey: string): Promise<{ externalId: string }>;
}
