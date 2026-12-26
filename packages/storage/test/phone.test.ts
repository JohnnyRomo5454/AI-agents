import type { CallEnding, TenantId } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { START, talkTo, useStorage } from "./helpers.ts";

const t = useStorage();
const DAY = 24 * 60 * 60_000;
const at = (days: number): string => new Date(Date.parse(START) + days * DAY).toISOString();
const phone = <T>(tenantId: TenantId, work: (phone: Parameters<Parameters<typeof t.storage.forServer>[1]>[1]["phone"]) => Promise<T>): Promise<T> => t.storage.forServer(tenantId, (_, server) => work(server.phone));

async function call(tenantId: TenantId, callId: string, startedAt: string, ending?: Partial<CallEnding>) {
  await t.storage.calls.open(tenantId, { callId, agentId: "support", from: "+16045550142", to: "", language: "en", startedAt });
  if (ending !== undefined) await t.storage.calls.end(tenantId, callId, { at: startedAt, endedBy: "caller", transcript: [], durationSeconds: 60, ...ending }, "en");
}

describe("how much the phone was used", () => {
  it("counts the calls of a time that ended, with what the platform said of some", async () => {
    const tenantId = await t.newTenant();
    await call(tenantId, "before", at(-1), { durationSeconds: 600 });
    await call(tenantId, "first", at(0), { durationSeconds: 90, costUsd: 0.2 });
    await call(tenantId, "second", at(1), { durationSeconds: 30 });
    await call(tenantId, "ringing", at(1));
    await call(tenantId, "after", at(2), { durationSeconds: 600 });
    expect(await phone(tenantId, (one) => one.usage(at(0), at(2)))).toEqual({ calls: 2, seconds: 120, costUsd: 0.2, pricedSeconds: 90 });
    expect(await phone(tenantId, (one) => one.usage(at(10), at(20)))).toEqual({ calls: 0, seconds: 0, costUsd: 0, pricedSeconds: 0 });
  });

  it("gives the calls in order, with their record", async () => {
    const tenantId = await t.newTenant();
    await call(tenantId, "b", at(1), {});
    await call(tenantId, "a", at(0), {});
    const report = { result: "message" as const, reason: "A quote", summary: "", done: [], nextSteps: [], warnings: [] };
    await t.storage.calls.saveReport(tenantId, "a", report);
    expect(await phone(tenantId, (one) => one.between(at(0), at(2)))).toMatchObject([{ callId: "a", from: "+16045550142", startedAt: at(0), seconds: 60, report }, { callId: "b" }]);
  });
});

describe("texts to customers", () => {
  it("leave once, also when two workers have them at the same time", async () => {
    const tenantId = await t.newTenant();
    const { id: conversationId } = await talkTo(t.storage, tenantId);
    const text = { id: "reminder:1", conversationId, contact: "hash", kind: "reminder" as const };
    const starts = await Promise.all([1, 2, 3].map(() => phone(tenantId, (one) => one.startText(text))));
    expect(starts.filter(Boolean)).toHaveLength(1);
    await phone(tenantId, (one) => one.endText(text.id, "sent", "SM1"));
    // What was sent is never forgotten: it would be sent again.
    await phone(tenantId, (one) => one.forgetText(text.id));
    expect(await phone(tenantId, (one) => one.startText(text))).toBe(false);
    expect(await phone(tenantId, (one) => one.lastText("hash", "reminder"))).toBe(t.clock.now().toISOString());
    expect(await phone(tenantId, (one) => one.lastText("hash", "review"))).toBeNull();
  });

  it("can be tried again when they did not leave, and one that was refused does not count", async () => {
    const tenantId = await t.newTenant();
    const { id: conversationId } = await talkTo(t.storage, tenantId);
    const text = { id: "review:1", conversationId, contact: "hash", kind: "review" as const };
    expect(await phone(tenantId, (one) => one.startText(text))).toBe(true);
    await phone(tenantId, (one) => one.forgetText(text.id));
    expect(await phone(tenantId, (one) => one.startText(text))).toBe(true);
    await phone(tenantId, (one) => one.endText(text.id, "refused"));
    expect(await phone(tenantId, (one) => one.lastText("hash", "review"))).toBeNull();
  });

  it("do not go to who asked for no more, until they ask for them again", async () => {
    const tenantId = await t.newTenant();
    const { id: conversationId } = await talkTo(t.storage, tenantId);
    const start = (id: string) => phone(tenantId, (one) => one.startText({ id, conversationId, contact: "hash", kind: "missed_call" }));
    await phone(tenantId, (one) => one.stopTexts("hash"));
    await phone(tenantId, (one) => one.stopTexts("hash"));
    expect(await phone(tenantId, (one) => one.wantsNoTexts("hash"))).toBe(true);
    expect(await start("m1")).toBe(false);
    await phone(tenantId, (one) => one.allowTexts("hash"));
    expect(await start("m1")).toBe(true);
  });

  it("about a visit need that they agreed, and the last call in which they did it counts", async () => {
    const tenantId = await t.newTenant();
    const [first, second] = [await talkTo(t.storage, tenantId, "u1"), await talkTo(t.storage, tenantId, "u2")];
    expect(await phone(tenantId, (one) => one.agreedToTexts("481927"))).toBeNull();
    await phone(tenantId, (one) => one.agreeToTexts("481927", first.id));
    await phone(tenantId, (one) => one.agreeToTexts("481927", second.id));
    expect(await phone(tenantId, (one) => one.agreedToTexts("481927"))).toBe(second.id);
  });

  it("are deleted with the person, who is still not written to", async () => {
    const tenantId = await t.newTenant();
    const { id: conversationId } = await talkTo(t.storage, tenantId, "u9");
    await phone(tenantId, (one) => one.startText({ id: "m1", conversationId, contact: "hash", kind: "missed_call" }));
    await phone(tenantId, (one) => one.stopTexts("hash"));
    await t.storage.forTenant(tenantId, (store) => store.privacy.eraseCustomer("whatsapp", "u9"));
    expect(await phone(tenantId, (one) => one.lastText("hash", "missed_call"))).toBeNull();
    expect(await phone(tenantId, (one) => one.wantsNoTexts("hash"))).toBe(true);
  });
});
