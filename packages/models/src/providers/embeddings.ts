import { AppError, type EmbeddingProvider, type EmbeddingResult } from "@ai-agents/contracts";
import { abortError, toAppError } from "@ai-agents/core";

export interface Batch {
  vectors: number[][];
  inputTokens: number;
}

export interface EmbeddingCalls {
  name: string;
  model: string;
  dimensions: number;
  /** The most texts that the provider takes in one request. */
  batchSize: number;
  timeoutMs: number;
  send: (texts: readonly string[], purpose: "document" | "query", signal: AbortSignal) => Promise<Batch>;
}

/** What every embedding adapter does the same way: batches, order, and checking what came back. */
export function embeddingProvider({ name, model, dimensions, batchSize, timeoutMs, send }: EmbeddingCalls): EmbeddingProvider {
  return {
    name,
    model,
    dimensions,
    async embed(texts, purpose): Promise<EmbeddingResult> {
      if (texts.some((text) => text.trim() === "")) throw new AppError("invalid_input", "An empty text has no meaning to embed");
      const vectors: number[][] = [];
      let inputTokens = 0;
      for (let start = 0; start < texts.length; start += batchSize) {
        const batch = texts.slice(start, start + batchSize);
        const signal = AbortSignal.timeout(timeoutMs);
        try {
          const answer = await send(batch, purpose, signal);
          if (answer.vectors.length !== batch.length || answer.vectors.some((vector) => vector.length !== dimensions)) {
            throw new AppError("unavailable", `${name} answered with vectors that do not match the request`);
          }
          vectors.push(...answer.vectors);
          inputTokens += answer.inputTokens;
        } catch (error) {
          throw signal.aborted ? abortError(signal) : toAppError(error);
        }
      }
      return { vectors, inputTokens };
    },
  };
}
