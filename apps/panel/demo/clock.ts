import { systemClock } from "@ai-agents/core";
import type { Clock } from "@ai-agents/contracts";

/** Writes the past while the demo is prepared, and then follows the real time. */
export class DemoClock implements Clock {
  #at: number | null = null;

  set(at: Date): void {
    this.#at = at.getTime();
  }

  advance(ms: number): void {
    if (this.#at !== null) this.#at += ms;
  }

  follow(): void {
    this.#at = null;
  }

  now(): Date {
    return this.#at === null ? systemClock.now() : new Date(this.#at);
  }
}
