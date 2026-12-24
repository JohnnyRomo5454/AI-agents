import { describe, expect, it, vi } from "vitest";
import { runConnected } from "../demo/scenario.ts";

vi.setConfig({ testTimeout: 60_000 });

describe("the connected demo", () => {
  it("ends a chat in a scored lead, a call in a calendar event and an invoice in the sheet", async () => {
    const lines: string[] = [];
    const { lead, visit, rows } = await runConnected((line) => lines.push(line));
    expect(lead).toMatchObject({ name: "Laura Gómez", email: "laura@example.test" });
    expect(lead.score).toMatch(/^(hot|warm|cold)$/);
    // Friday, July 24, at 9:00 in Chicago.
    expect(visit).toEqual({ summary: "Water heater inspection for Emma Stone", startsAt: "2026-07-24T14:00:00.000Z" });
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((row) => row.number)).size).toBe(1);
    expect(lines.join("\n")).toContain("→ In Google Sheets");
  });
});
