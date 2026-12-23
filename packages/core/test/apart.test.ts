import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { runApart } from "../src/apart/index.ts";

vi.setConfig({ testTimeout: 60_000 });

const script = fileURLToPath(new URL("./apart-worker.ts", import.meta.url));
const run = (order: string, limits = {}) => runApart<string, string>(script, order, { timeoutMs: 20_000, maxMemoryMb: 64, ...limits });

describe("work in its own process", () => {
  // The process used to leave by itself, and under load its end was seen before its answer. Reading two hundred
  // documents at once showed it: agents/document-reader/test/process.test.ts.
  it("gives its answer, also many at once", async () => {
    for (let round = 0; round < 5; round++) {
      const results = await Promise.all(Array.from({ length: 8 }, () => run("echo")));
      expect(results).toEqual(Array(8).fill({ ok: true, output: "echo" }));
    }
  });

  it.each([
    ["fail", {}, { ok: false, reason: "failed", message: "it did not work" }],
    ["crash", {}, { ok: false, reason: "crashed" }],
    ["hang", { timeoutMs: 1000 }, { ok: false, reason: "timeout" }],
    ["memory", {}, { ok: false, reason: "memory" }],
  ] as const)("says why it gave nothing: %s", async (order, limits, result) => {
    expect(await run(order, limits)).toEqual(result);
  });

  it("stops when the one who asked stops", async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 200);
    await expect(runApart(script, "hang", { timeoutMs: 20_000, maxMemoryMb: 64 }, stop.signal)).rejects.toThrow();
  });
});
