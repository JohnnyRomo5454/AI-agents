import { describe, expect, it } from "vitest";
import { ManualClock, randomIds, seededRandom, sequentialIds } from "../src/index.ts";

describe("clock, ids and randomness", () => {
  it("moves the clock only when told to, and never shares its date", () => {
    const clock = new ManualClock("2026-01-05T10:00:00Z");
    clock.now().setFullYear(1999);
    expect(clock.now().toISOString()).toBe("2026-01-05T10:00:00.000Z");
    clock.advance(1500);
    expect(clock.now().toISOString()).toBe("2026-01-05T10:00:01.500Z");
    expect(() => new ManualClock("soon")).toThrow(RangeError);
  });

  it("counts ids per prefix, separately in each generator", () => {
    const ids = sequentialIds();
    expect([ids("run"), ids("run"), ids("msg"), sequentialIds()("run")]).toEqual(["run_1", "run_2", "msg_1", "run_1"]);
  });

  it("does not repeat real ids", () => {
    expect(randomIds("run")).toMatch(/^run_[0-9a-f-]{36}$/);
    expect(randomIds("run")).not.toBe(randomIds("run"));
  });

  it("gives the same numbers for the same seed, all from 0 to 1", () => {
    const take = (seed: number) => Array.from({ length: 100 }, seededRandom(seed));
    expect(take(7)).toEqual(take(7));
    expect(take(7)).not.toEqual(take(8));
    expect(take(7).every((value) => value >= 0 && value < 1)).toBe(true);
  });
});
