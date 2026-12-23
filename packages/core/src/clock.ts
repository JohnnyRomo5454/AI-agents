import type { Clock } from "@ai-agents/contracts";

export const systemClock: Clock = { now: () => new Date() };

/** A clock that only moves when told to. For tests and demos. */
export class ManualClock implements Clock {
  #time: number;

  constructor(start: Date | string) {
    this.#time = new Date(start).getTime();
    if (Number.isNaN(this.#time)) throw new RangeError("ManualClock needs a valid date");
  }

  now(): Date {
    return new Date(this.#time);
  }

  advance(ms: number): void {
    this.#time += ms;
  }
}
