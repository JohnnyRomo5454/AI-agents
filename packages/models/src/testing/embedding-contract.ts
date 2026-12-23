import assert from "node:assert/strict";
import { AppError, type EmbeddingProvider } from "@ai-agents/contracts";
import type { ContractCase } from "./model-contract.ts";

/** A real adapter plays the answers recorded for `contractTexts`, in batches or one by one. */
export type CreateEmbeddings = () => EmbeddingProvider | Promise<EmbeddingProvider>;

/** The exact texts that the contract sends, to record real answers for them. */
export const contractTexts = [
  "Refunds are paid back within 5 days",
  "The refund is paid back in 5 days",
  "Our team brings its own vacuum cleaner",
] as const;

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const dot = a.reduce((total, value, index) => total + value * (b[index] ?? 0), 0);
  return dot / (Math.hypot(...a) * Math.hypot(...b));
}

async function embed(provider: EmbeddingProvider, texts: readonly string[]): Promise<number[][]> {
  const { vectors } = await provider.embed(texts, "document");
  assert.equal(vectors.length, texts.length, "One vector per text");
  return vectors;
}

export const embeddingProviderContract: readonly ContractCase<CreateEmbeddings>[] = [
  {
    name: "says which model makes the vectors",
    check: async (create) => {
      const provider = await create();
      assert.notEqual(provider.name, "");
      assert.notEqual(provider.model, "");
    },
  },
  {
    name: "gives vectors of the promised size that can be compared",
    check: async (create) => {
      const provider = await create();
      for (const vector of await embed(provider, contractTexts)) {
        assert.equal(vector.length, provider.dimensions);
        assert.ok(vector.every(Number.isFinite), "Only finite numbers");
        assert.ok(vector.some((value) => value !== 0), "A vector of zeros cannot be compared");
      }
    },
  },
  {
    name: "keeps the order of the texts",
    check: async (create) => {
      const provider = await create();
      const together = await embed(provider, contractTexts);
      for (const [index, text] of contractTexts.entries()) {
        const [alone = []] = await embed(provider, [text]);
        assert.ok(cosineSimilarity(alone, together[index] ?? []) > 0.999, `The vector ${index} belongs to another text`);
      }
    },
  },
  {
    name: "puts similar texts closer than different ones",
    check: async (create) => {
      const [refund = [], sameRefund = [], vacuum = []] = await embed(await create(), contractTexts);
      assert.ok(cosineSimilarity(refund, sameRefund) > cosineSimilarity(refund, vacuum));
    },
  },
  {
    name: "says how many tokens it charges for",
    check: async (create) => {
      const provider = await create();
      const one = await provider.embed(contractTexts.slice(0, 1), "document");
      const all = await provider.embed(contractTexts, "document");
      assert.ok(Number.isInteger(one.inputTokens) && one.inputTokens > 0, "A whole number above 0");
      assert.ok(all.inputTokens > one.inputTokens, "More texts, more tokens");
    },
  },
  {
    name: "accepts an empty list",
    check: async (create) => assert.deepEqual(await (await create()).embed([], "query"), { vectors: [], inputTokens: 0 }),
  },
  {
    name: "rejects an empty text instead of inventing a vector",
    check: async (create) => {
      const provider = await create();
      await assert.rejects(provider.embed(["fine", "  "], "document"), (error) => error instanceof AppError && error.code === "invalid_input");
    },
  },
];
