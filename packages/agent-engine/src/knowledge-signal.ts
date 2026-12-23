import type { ModelMessage } from "@ai-agents/contracts";
import { z } from "zod";
import { splitTurns } from "./context.ts";

/** Any tool whose result looks like this is a search in the knowledge base. */
const searchResult = z.looseObject({ answerable: z.boolean(), hits: z.array(z.unknown()) });

/** Whether a search found support. Undefined when the result is not of a search. */
function foundSupport(content: string): boolean | undefined {
  try {
    return searchResult.safeParse(JSON.parse(content)).data?.answerable;
  } catch {
    // A long result arrives cut. Only results with content are long, so it did find something.
    return content.startsWith('{"answerable":true') ? true : undefined;
  }
}

/** True: it found support. False: it searched and found nothing. Undefined: it did not search, as in "thank you". */
export function turnAnswered(turn: readonly ModelMessage[]): boolean | undefined {
  const searches = turn
    .flatMap((message) => (message.role === "tool" ? message.results : []))
    .flatMap(({ content }) => foundSupport(content) ?? []);
  return searches.length === 0 ? undefined : searches.includes(true);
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
