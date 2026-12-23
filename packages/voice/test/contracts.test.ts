import type { TenantId } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { MemoryCallStore } from "../src/index.ts";
import { callStoreContract, FakeVoicePlatform, voicePlatformContract } from "../src/testing/index.ts";
import { ASKED, BOOK, createWorld, NOW, talk } from "./helpers.ts";

describe("the calls in memory", () => {
  it.each(callStoreContract)("$name", ({ check }) => check(() => ({ store: new MemoryCallStore(), mine: "a" as TenantId, theirs: "b" as TenantId })));
});

describe("the fake platform", () => {
  const create = () => {
    const platform = new FakeVoicePlatform();
    return { platform, signed: (event: Parameters<FakeVoicePlatform["signed"]>[0]) => platform.signed(event) };
  };
  it.each(voicePlatformContract)("$name", ({ check }) => check(create));

  it("answers a webhook through the gateway, and nothing to one that is not signed", async () => {
    const { gateway, ran } = createWorld();
    const { platform } = create();
    const request = platform.signed({ type: "call_started", callId: "c1", from: "", to: "", at: NOW }, { type: "tool_requested", callId: "c1", toolCallId: "t1", ...BOOK, transcript: talk(...ASKED) });
    expect(await gateway.receive(platform, request)).toMatchObject({ results: [{ toolCallId: "t1", data: { status: "waiting_for_their_yes" } }] });
    await expect(gateway.receive(platform, { ...request, headers: {} })).rejects.toMatchObject({ code: "unauthorized" });
    expect(await gateway.receive(platform, platform.signed({ type: "call_ended", callId: "c1", at: NOW, endedBy: "caller", transcript: [], durationSeconds: 1 }))).toEqual({});
    expect(ran).toEqual([]);
  });
});
