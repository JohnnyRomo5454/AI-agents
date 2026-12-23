/* What a document keeps between one step and the next, and the jobs that move it. */
import type { ExtractedField, NewJob, ProcessedDocument, Timestamp } from "@ai-agents/contracts";
import { z } from "zod";
import { extraction } from "./model.ts";

export const STEPS = ["read", "classify", "extract", "check", "decide", "export"] as const;
export type Step = (typeof STEPS)[number];

export const jobType = (step: Step): string => `documents.${step}`;

export const payloadSchema = z.object({ documentId: z.string(), rev: z.int() });

/** One more attempt after a bad answer or a model that is down, and a last one. */
const ATTEMPTS = 3;

export function jobFor(step: Step, documentId: string, rev: number, later?: { at: Timestamp; why: string }): NewJob {
  return {
    type: jobType(step),
    payload: { documentId, rev },
    dedupeKey: `documents:${documentId}:${step}:${rev}${later === undefined ? "" : `:${later.why}:${later.at}`}`,
    maxAttempts: ATTEMPTS,
    ...(later === undefined ? {} : { runAt: later.at }),
  };
}

const field = z.object({
  value: z.unknown(),
  confidence: z.enum(["high", "review"]),
  evidence: z.object({ page: z.int(), quote: z.string() }).optional(),
  issue: z.string().optional(),
});

export const workSchema = z.object({
  /** The step that comes next. "done": nothing runs until a person asks. */
  step: z.enum([...STEPS, "done"]),
  /** Grows each time the process is started again, so old jobs do nothing. */
  rev: z.int(),
  pages: z.array(z.object({ text: z.string(), kind: z.enum(["text", "scan", "ocr"]), hasHiddenText: z.boolean() })).optional(),
  range: z.object({ from: z.int(), to: z.int() }).optional(),
  raw: extraction.optional(),
  second: extraction.optional(),
  /** The fields as the checks left them, before the business rules. A correction starts from here. */
  checked: z.record(z.string(), z.custom<ExtractedField>((value) => field.safeParse(value).success)).optional(),
  /** Warnings that come from the file itself and stay. */
  warnings: z.array(z.string()).optional(),
  /** Where it stopped, to try again from there. */
  failedAt: z.enum(STEPS).optional(),
});
export type Work = z.infer<typeof workSchema>;

export const bumped = (document: ProcessedDocument): ProcessedDocument => ({ ...document, revision: (document.revision ?? 0) + 1 });
