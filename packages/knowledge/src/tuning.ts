import { z } from "zod";

/**
 * How to turn what was found into a score from 0 to 1. Every embedding model has its own scale: with one, two
 * texts about different things are 0.1 alike, and with another, 0.7. So each model has its own numbers, and they
 * are measured with questions, never guessed: `npm run knowledge:score -- --calibrate`.
 */
export const tuningSchema = z
  .strictObject({
    /** Similarity of a text that has nothing to do with the question. It counts as 0. */
    unrelated: z.number().min(-1).max(1),
    /** Similarity of a text that answers it. It counts as 1. */
    related: z.number().min(-1).max(1),
    /** How much the vectors count in the score, from 0 to 1. The rest are the words. */
    vectorWeight: z.number().min(0).max(1),
    /** Below this score, the documents do not have the answer. */
    threshold: z.number().min(0).max(1),
  })
  .refine(({ unrelated, related }) => related > unrelated, "`related` must be above `unrelated`");

export type SearchTuning = z.infer<typeof tuningSchema>;

/** By name of the embedding model. */
export type Tunings = Readonly<Record<string, SearchTuning>>;

const clamp = (value: number): number => Math.min(1, Math.max(0, value));

export function scoreOf({ similarity, coverage }: { similarity: number; coverage: number }, tuning: SearchTuning): number {
  const { unrelated, related, vectorWeight } = tuning;
  return vectorWeight * clamp((similarity - unrelated) / (related - unrelated)) + (1 - vectorWeight) * clamp(coverage);
}
