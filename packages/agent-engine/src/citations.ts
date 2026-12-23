import type { Citation, ModelMessage, NumberedCitation } from "@ai-agents/contracts";

/** Written by the search tools in their results. Inside a text the quotes are escaped, so a document cannot imitate it. */
const NUMBER_IN_RESULT = /(?<!\\)"number":(\d{1,9})/g;
/** "[3]", "[1, 2]", with the space before it. */
const MARK = /(\s*)\[(\s*\d{1,9}(?:\s*,\s*\d{1,9})*\s*)\]/g;
/**
 * The sources that the tools of one run found. The model only writes a number, and the code turns it into
 * a citation: a source that nobody found cannot be cited.
 */
export class CitationBook {
  readonly #sources = new Map<string, NumberedCitation>();
  readonly #cited = new Map<number, NumberedCitation>();
  readonly #rejected = new Set<number>();
  #last: number;

  /** Goes on after the numbers that the model can still see in the conversation, so no number means two things. */
  constructor(history: readonly ModelMessage[]) {
    const results = history.flatMap((message) => (message.role === "tool" ? message.results : []));
    this.#last = Math.max(0, ...results.flatMap(({ content }) => [...content.matchAll(NUMBER_IN_RESULT)].map(([, number]) => Number(number))));
  }

  /** The same source found twice keeps its number. */
  readonly cite = ({ documentId, title, locator, quote }: Citation): number => {
    const key = JSON.stringify([documentId, locator, quote]);
    const known = this.#sources.get(key);
    if (known !== undefined) return known.number;
    const source = { number: ++this.#last, documentId, title, locator, quote };
    this.#sources.set(key, source);
    return source.number;
  };

  /** All the ones that can be cited now. */
  get sources(): NumberedCitation[] {
    return [...this.#sources.values()];
  }

  /** What the answer really cites, in the order in which it does. */
  get cited(): NumberedCitation[] {
    return [...this.#cited.values()];
  }

  /** Numbers that the model wrote and no source of this run has. */
  get rejected(): number[] {
    return [...this.#rejected];
  }

  /** Leaves in a passage only the numbers that exist. What passes here is what the customer reads. */
  clean(text: string): string {
    return text.replace(MARK, (_, space: string, list: string) => {
      const valid = list.split(",").map(Number).filter((number) => this.#accept(number));
      return valid.length === 0 ? "" : `${space}[${valid.join(", ")}]`;
    });
  }

  #accept(number: number): boolean {
    const source = [...this.#sources.values()].find((one) => one.number === number);
    if (source === undefined) this.#rejected.add(number);
    else this.#cited.set(number, source);
    return source !== undefined;
  }
}
