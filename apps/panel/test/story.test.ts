import { describe, expect, it } from "vitest";
import { playDay } from "../demo/story.ts";
import { openWorld } from "../demo/world.ts";

describe("npm run demo:all", () => {
  it("goes from a question on the website to an approved invoice, and the panel has all of it", async () => {
    const world = await openWorld({ serverSecret: "a-secret-of-the-server-only-for-these-tests", logLevel: "error", history: false });
    const lines: string[] = [];
    try {
      const day = await playDay(world, (line) => lines.push(line), new Date("2026-07-20T15:00:00.000Z"));

      expect(day.answer).toEqual({ text: expect.stringContaining("$210") as string, source: "Services and prices 2026" });
      expect(day.booked).toMatchObject({ service: "Deep cleaning", customerName: "Laura Gomez" });
      expect(day.invoice).toMatchObject({ before: "needs_review", after: "approved", warnings: [expect.stringContaining("91.00")] });
      // The chat and the call are conversations, and the call is also in its own screen.
      expect(day.panel).toMatchObject({ conversations: 2, calls: 1, documents: 1 });
      expect(day.panel.spentUsd).toBeGreaterThan(0);
      expect(lines.join("\n")).toContain("Do you confirm?");
    } finally {
      await world.close();
    }
  }, 120_000);
});
