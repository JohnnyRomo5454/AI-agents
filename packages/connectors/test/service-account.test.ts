import type { TenantId } from "@ai-agents/contracts";
import { ManualClock, seededRandom } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { googleSheet, GoogleCalendar, MemoryCoordinator, readServiceAccount, ServiceAccount } from "../src/index.ts";
import { byHost, fakeGoogleCalendar, fakeServiceAccount, fakeSheets } from "../src/testing/index.ts";

const tenantId = "arce" as TenantId;

function world() {
  const clock = new ManualClock("2026-07-20T15:00:00.000Z");
  const google = fakeServiceAccount(clock);
  const account = new ServiceAccount({ key: readServiceAccount(google.file), clock, fetch: google.fetch });
  return { clock, google, account };
}

describe("a Google service account", () => {
  it("signs with its key, and uses the same access until a bit before it ends", async () => {
    const { clock, google, account } = world();
    const used = async () => account.use(tenantId, async (token) => token);
    expect(await Promise.all([used(), used(), used()])).toEqual(["robot-1", "robot-1", "robot-1"]);
    clock.advance(58 * 60_000);
    expect(await used()).toBe("robot-1");
    clock.advance(2 * 60_000);
    expect(await used()).toBe("robot-2");
    expect(google.issued()).toBe(2);
  });

  it("asks for another access when this one stopped working, and tries once more", async () => {
    const { google, account } = world();
    const sheets = fakeSheets("sheet-1", "robot-2");
    const table = googleSheet({ tenantId, spreadsheetId: "sheet-1", sheet: "Calls", keyColumn: "Call", access: account, coordinator: new MemoryCoordinator(new ManualClock("2026-07-20T15:00:00.000Z")), clock: new ManualClock("2026-07-20T15:00:00.000Z"), token: () => "me", sleep: async () => undefined, fetch: sheets.fetch });
    await table.add("c1", ["Name"], [{ Name: "=Laura" }]);
    await table.add("c1", ["Name"], [{ Name: "=Laura" }]);
    expect(sheets.grid("Calls")).toEqual([["Call", "Name"], ["c1#1", "=Laura"]]);
    expect(await table.header()).toEqual(["Call", "Name"]);
    expect(google.issued()).toBe(2);
  });

  it("says that the key is no good any more, and does not insist", async () => {
    const { google, account } = world();
    google.deleteKey();
    await expect(account.use(tenantId, async (token) => token)).rejects.toMatchObject({ code: "unauthorized" });
    expect(google.requests).toHaveLength(1);
  });

  it("is not let in where nobody invited it, and says it", async () => {
    const { account } = world();
    const sheets = fakeSheets("sheet-1", "somebody else");
    const clock = new ManualClock("2026-07-20T15:00:00.000Z");
    const table = googleSheet({ tenantId, spreadsheetId: "sheet-1", sheet: "Calls", access: account, coordinator: new MemoryCoordinator(clock), clock, token: () => "me", sleep: async () => undefined, fetch: sheets.fetch });
    await expect(table.header()).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("books in the calendar that was shared with it", async () => {
    const { clock, google, account } = world();
    const calendar = fakeGoogleCalendar({ "arce@group.calendar.test": "robot-1" });
    const port = new GoogleCalendar({
      rules: { [tenantId]: { timeZone: "America/Vancouver", services: { Cleaning: 120 }, hours: { 2: [{ from: "08:00", to: "18:00" }] }, marginMinutes: 30, stepMinutes: 60, noticeMinutes: 60, horizonDays: 30 } },
      calendarId: () => "arce@group.calendar.test",
      access: account,
      clock,
      random: seededRandom(1),
      fetch: byHost({ "www.googleapis.com": calendar.fetch }),
    });
    const [slot] = await port.findSlots(tenantId, { service: "Cleaning", from: "2026-07-21T00:00:00Z", to: "2026-07-22T00:00:00Z" });
    expect(slot).toBeDefined();
    await port.book(tenantId, { service: "Cleaning", customerName: "Ana López", customerPhone: "6045550142", startsAt: slot?.startsAt ?? "", endsAt: slot?.endsAt ?? "" }, "k1");
    expect(calendar.events("arce@group.calendar.test")).toHaveLength(1);
    expect(google.issued()).toBe(1);
  });

  it.each([
    ["nothing", ""],
    ["something else", '{"type":"authorized_user"}'],
    ["a private key that was cut", JSON.stringify({ type: "service_account", client_email: "a@b.test", private_key: "-----BEGIN PRIVATE KEY-----\nMII" })],
  ])("refuses %s, without saying what was inside", (_, text) => {
    const read = () => readServiceAccount(text);
    expect(read).toThrow("The key of the Google service account is not valid");
    expect(read).not.toThrow("MII");
  });
});
