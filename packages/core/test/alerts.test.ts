import { describe, expect, it } from "vitest";
import { Alerts, ManualClock, MockAlertChannel, createLogger, type AlertChannel } from "../src/index.ts";

const clock = new ManualClock("2026-01-05T10:00:00Z");
const alert = { level: "warning", title: "Waiting for a person", message: "Nobody took the chat in 10 min" } as const;

describe("Alerts", () => {
  it("sends to every channel with the time", async () => {
    const slack = new MockAlertChannel("slack");
    const email = new MockAlertChannel("email");
    const result = await new Alerts({ channels: [slack, email], clock }).send(alert);
    expect(result).toEqual({ delivered: ["slack", "email"], failed: [] });
    expect(slack.sent).toEqual([{ ...alert, at: "2026-01-05T10:00:00.000Z" }]);
    expect(email.sent).toEqual(slack.sent);
  });

  it("a broken channel is reported and logged, and the others still get the alert", async () => {
    const lines: string[] = [];
    const logger = createLogger({ sink: (line) => lines.push(line) });
    const broken: AlertChannel = { name: "sms", send: () => Promise.reject(new Error("down")) };
    const fine = new MockAlertChannel();
    const result = await new Alerts({ channels: [broken, fine], clock, logger }).send(alert);
    expect(result.delivered).toEqual(["mock"]);
    expect(result.failed).toMatchObject([{ channel: "sms", error: { name: "AppError", message: "down" } }]);
    expect(fine.sent).toHaveLength(1);
    expect(lines).toHaveLength(1);
  });
});
