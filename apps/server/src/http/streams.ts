/** How many live connections are open now. In memory: what they use up belongs to this process. */
import { AppError } from "@ai-agents/contracts";

export class OpenStreams {
  readonly #open = new Map<string, number>();

  /** Counts one more under every key, or none when one of them is full. Returns how to stop counting it. */
  open(places: readonly { key: string; max: number }[]): () => void {
    if (places.some(({ key, max }) => (this.#open.get(key) ?? 0) >= max)) throw new AppError("rate_limited", "Too many live connections are open");
    for (const { key } of places) this.#open.set(key, (this.#open.get(key) ?? 0) + 1);
    return () => {
      for (const { key } of places) {
        const left = (this.#open.get(key) ?? 0) - 1;
        if (left > 0) this.#open.set(key, left);
        else this.#open.delete(key);
      }
    };
  }
}
