/**
 * The end of a sentence with its citations, or of a line. What comes next decides it: "3 p. m." goes on in
 * lowercase, and a "[" can still be the citation of what was just said.
 */
const END = /(?:[.!?…]["”»')*_]*(?:\s*\[[\d,\s]{1,60}\])*\s+(?=[^\s[\p{Ll}])|\n\s*(?=[^\s[]))/u;

/** Joins the pieces of a model into whole sentences, so each one can be checked before anybody reads it. */
export class Passages {
  #waiting = "";

  push(piece: string): string[] {
    this.#waiting += piece;
    const ready: string[] = [];
    for (let end = END.exec(this.#waiting); end !== null; end = END.exec(this.#waiting)) {
      const length = end.index + end[0].length;
      ready.push(this.#waiting.slice(0, length));
      this.#waiting = this.#waiting.slice(length);
    }
    return ready;
  }

  /** What was left without an end. */
  end(): string {
    const rest = this.#waiting;
    this.#waiting = "";
    return rest;
  }
}
