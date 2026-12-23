import type { Citation, ModelMessage } from "@ai-agents/contracts";
import { z } from "zod";
import { splitTurns } from "./context.ts";

/** Any tool whose result looks like `SearchResult` is a search in the knowledge base. */
const searchResult = z.looseObject({
  answerable: z.boolean(),
  hits: z.array(
    z.looseObject({
      citation: z.object({ documentId: z.string(), title: z.string(), locator: z.string(), quote: z.string() }),
    }),
  ),
});

export function readSearch(output: unknown): { answerable: boolean; citations: Citation[] } | undefined {
  const parsed = searchResult.safeParse(output);
  if (!parsed.success) return undefined;
  const { answerable, hits } = parsed.data;
  return { answerable, citations: answerable ? hits.map(({ citation }) => citation) : [] };
}

function readContent(content: string): unknown {
  try {
    return JSON.parse(content) as unknown;
  } catch {
    // A long result arrives cut. Only results with content are long, so it did find something.
    return content.startsWith('{"answerable":true') ? { answerable: true, hits: [] } : undefined;
  }
}

/** True: it found support. False: it searched and found nothing. Undefined: it did not search, as in "thank you". */
export function turnAnswered(turn: readonly ModelMessage[]): boolean | undefined {
  const searches = turn
    .flatMap((message) => (message.role === "tool" ? message.results : []))
    .flatMap(({ content }) => readSearch(readContent(content)) ?? []);
  return searches.length === 0 ? undefined : searches.some(({ answerable }) => answerable);
}

/** Answers in a row without support, ending now. Turns without a search neither count nor break the row. */
export function unansweredInARow(messages: readonly ModelMessage[]): number {
  let count = 0;
  for (const turn of splitTurns(messages).reverse()) {
    const answered = turnAnswered(turn);
    if (answered === true) break;
    if (answered === false) count++;
  }
  return count;
}
