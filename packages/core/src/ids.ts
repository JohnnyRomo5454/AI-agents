import { randomUUID } from "node:crypto";

/** Returns a new id with the prefix: "run" gives "run_...". Injected, so tests know every id beforehand. */
export type IdGenerator = (prefix: string) => string;

export const randomIds: IdGenerator = (prefix) => `${prefix}_${randomUUID()}`;

/** run_1, run_2, msg_1... For tests and demos. */
export function sequentialIds(): IdGenerator {
  const last = new Map<string, number>();
  return (prefix) => {
    const next = (last.get(prefix) ?? 0) + 1;
    last.set(prefix, next);
    return `${prefix}_${next}`;
  };
}

/** A number from 0 up to, not including, 1. */
export type Random = () => number;

export const systemRandom: Random = Math.random;

/** Same seed, same numbers (mulberry32). Never use it for anything secret. */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}
