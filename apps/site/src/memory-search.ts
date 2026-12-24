/**
 * The search of the knowledge base without its database, for the chat of the page: the same words, the same vectors,
 * the same joining of both searches and the same ranking. Only the full text part is done here instead of in
 * Postgres, with a much simpler stemmer. `test/parity.test.ts` compares both with the questions of the scenario.
 */
import type { Chunk, KnowledgeBase } from "@ai-agents/contracts";
import { completeQuestion, indexedWords, toCandidates, toResult, type SearchTuning } from "@ai-agents/knowledge/search";
import { MockEmbeddings } from "@ai-agents/models";

export interface PublicChunk {
  chunk: Chunk;
  title: string;
  updatedAt: string;
}

export interface SearchData {
  /** Only of the documents that the customers may read. */
  chunks: PublicChunk[];
  tuning: SearchTuning;
}

/** The same numbers as the SQL search. */
const CANDIDATES = 30;
const HITS = 6;

/** "cleaning" and "cleans" are one word, and so are "cancelan" and "cancelamos". Rough: the two sides go through it. */
export function stem(word: string): string {
  if (/\d/.test(word) || word.length < 4) return word;
  const english = word.replace(/ies$/, "y").replace(/(ing|ed|es|s)$/, "");
  const root = (english.length < 3 ? word : english).replace(/(?<=.{3})(amos|emos|imos|amo|emo|imo|ando|iendo|ado|ido|an|en|ar|er|ir)$/, "");
  return root.replace(/(?<=.{3})[aeoy]$/, "").replace(/(?<=.{2})([bdfglmnprt])\1$/, "$1");
}

const cosine = (a: readonly number[], b: readonly number[]): number => a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0) / (Math.hypot(...a) * Math.hypot(...b) || 1);

export async function memorySearch({ chunks, tuning }: SearchData): Promise<Pick<KnowledgeBase, "search">> {
  const embeddings = new MockEmbeddings();
  const embedded = ({ title, chunk }: PublicChunk): string => [title, chunk.headingPath, chunk.text].filter((part) => part !== "").join("\n");
  const { vectors } = await embeddings.embed(chunks.map(embedded), "document");
  const indexed = chunks.map((one, index) => ({ ...one, vector: vectors[index] ?? [], stems: new Set(indexedWords(embedded(one)).split(" ").map(stem)) }));

  return {
    async search({ query, context = [], limit = HITS }) {
      const question = completeQuestion(query.slice(0, 1000), context);
      const [vector = []] = (await embeddings.embed([question.text], "query")).vectors;
      const asked = question.words.map(({ word, weight }) => {
        const found = new Set(indexed.filter(({ stems }) => stems.has(stem(word))).map(({ chunk }) => chunk.id));
        return { found, weight: weight * Math.log(1 + indexed.length / (found.size + 0.5)) };
      });
      const total = asked.reduce((sum, { weight }) => sum + weight, 0);
      const compared = indexed.map(({ chunk, title, updatedAt, vector: other }) => ({
        chunk,
        title,
        updatedAt,
        similarity: cosine(other, vector),
        coverage: total === 0 ? 0 : asked.reduce((sum, { found, weight }) => sum + (found.has(chunk.id) ? weight : 0), 0) / total,
      }));
      const byId = (a: { chunk: Chunk }, b: { chunk: Chunk }): number => a.chunk.id.localeCompare(b.chunk.id);
      const vectorOrder = compared.toSorted((a, b) => b.similarity - a.similarity || byId(a, b));
      const wordRank = new Map(compared.toSorted((a, b) => b.coverage - a.coverage || b.similarity - a.similarity || byId(a, b)).map((one, index) => [one, index + 1]));
      const matches = vectorOrder
        .map((one, index) => ({ ...one, vectorRank: index + 1, wordRank: wordRank.get(one) ?? 0 }))
        .filter((one) => one.vectorRank <= CANDIDATES || (one.wordRank <= CANDIDATES && one.coverage > 0));
      return toResult(toCandidates(matches, question.words), { tuning, limit });
    },
  };
}
