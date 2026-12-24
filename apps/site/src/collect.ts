/** What the chat of the page reads: the public documents of Bright Home, cut and dated by the real knowledge base. */
import { brightHomeTunings, BRIGHT_HOME } from "@ai-agents/support/bright-home";
import { openBrightHome } from "@ai-agents/support/testing";
import { MockEmbeddings } from "@ai-agents/models";
import type { SearchData } from "./memory-search.ts";

export async function collectData(): Promise<SearchData> {
  const { storage, close } = await openBrightHome();
  try {
    const embeddings = new MockEmbeddings();
    const tuning = brightHomeTunings[embeddings.model];
    if (tuning === undefined) throw new Error(`The search is not adjusted for ${embeddings.model}`);
    const [vector = []] = (await embeddings.embed(["all"], "query")).vectors;
    // Only the collection that the agent for customers reads: the rest must never reach a public page.
    const matches = await storage.forTenant(BRIGHT_HOME, ({ knowledge }) => knowledge.search({ collections: ["public"], model: embeddings.model, vector, words: [], limit: 10_000 }));
    const chunks = matches.map(({ chunk, title, updatedAt }) => ({ chunk, title, updatedAt })).toSorted((a, b) => a.chunk.id.localeCompare(b.chunk.id));
    return { chunks, tuning };
  } finally {
    await close();
  }
}
