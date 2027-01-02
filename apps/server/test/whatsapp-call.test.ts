/** Somebody calls the WhatsApp of a business: the assistant of its phone answers. */
import type { VoiceEvent } from "@ai-agents/contracts";
import { retellBody } from "@ai-agents/voice/testing";
import { describe, expect, it } from "vitest";
import { connectChannel, renewWhatsApp } from "../src/index.ts";
import { createPhoneWorld, example, HOUR, LAURA, type PhoneWorldOptions } from "./phone-world.ts";

const ID = "limpieza-arce";
const AGENT = "agent_arce";
const FROM = LAURA.slice(1);
const OFFER = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\nm=audio 3480 UDP/TLS/RTP/SAVPF 111";
type Written = NonNullable<PhoneWorldOptions["businesses"]>[string];

async function ringing({ change = (file) => file, agents = { [ID]: AGENT }, now }: { change?: (file: Written) => Written; agents?: Record<string, string>; now?: string } = {}) {
  const world = await createPhoneWorld({ businesses: { [ID]: change(example(ID)) }, agents, ...(now === undefined ? {} : { now }) });
  const { whatsapp, retell } = world;
  const { path, connectionId } = await connectChannel(world.runtime, { channel: "whatsapp", tenantId: ID, agentId: "chat", phoneNumberId: whatsapp.phoneNumberId, appSecret: whatsapp.appSecret, verifyToken: whatsapp.verifyToken, accessToken: whatsapp.accessToken });
  const ring = async (id = "wacid.1", sdp = OFFER) => world.deliverTo(path, whatsapp.calling(id, FROM, sdp));
  /** What Retell tells of a call that we created, with what we wrote in it. */
  const tells = async (event: VoiceEvent) => {
    const body = retellBody(event) as { call: Record<string, unknown> };
    const call = retell.webCalls.find(({ callId }) => callId === event.callId);
    return world.deliver(ID)(retell.signed({ ...body, call: { ...body.call, call_type: "web_call", metadata: call?.metadata } }, world.clock.now()));
  };
  const done = () => whatsapp.ofCalls.map(({ call_id, action }) => `${call_id} ${action}`);
  return { ...world, path, connectionId, ring, tells, done };
}

describe("a call by WhatsApp", () => {
  it("is answered by the assistant of the phone, and the audio never passes through here", async () => {
    const world = await ringing();
    expect((await world.ring()).status).toBe(200);

    expect(world.retell.webCalls).toEqual([{ callId: "call_web_1", agentId: AGENT, offer: OFFER, metadata: { channel: "whatsapp", from: LAURA, whatsapp_call: "wacid.1", connection: world.connectionId } }]);
    const answer = `v=0\r\nanswer to ${OFFER}`;
    expect(world.whatsapp.ofCalls).toEqual([{ call_id: "wacid.1", action: "pre_accept", sdp: answer }, { call_id: "wacid.1", action: "accept", sdp: answer }]);
    expect(world.whatsapp.sent).toEqual([]);
    // Neither the keys nor the addresses of a connection are in the log.
    expect(world.lines.join("\n")).not.toMatch(/token_of_|fake-whatsapp-access|127\.0\.0\.1/);
  });

  it("that is delivered twice is answered once", async () => {
    const world = await ringing();
    await world.ring();
    await world.ring();
    expect(world.retell.webCalls).toHaveLength(1);
    expect(world.done()).toEqual(["wacid.1 pre_accept", "wacid.1 accept"]);
  });

  it("is kept as one more call, with who called, and ends in WhatsApp when the assistant hangs up", async () => {
    const world = await ringing();
    await world.ring();
    const callId = "call_web_1";
    const at = world.clock.now().toISOString();
    await world.tells({ type: "call_started", callId, from: "", to: "", at });
    const transcript = [{ speaker: "caller" as const, text: "Quiero que me llamen para una cotización", atSeconds: 3 }];
    await world.tells({ type: "tool_requested", callId, toolCallId: "t1", tool: "take_message", input: { about: "Quiere una cotización", name: "Laura Gómez", phone: LAURA }, transcript });
    expect(world.done()).not.toContain("wacid.1 terminate");
    await world.tells({ type: "call_ended", callId, at, endedBy: "agent", transcript, durationSeconds: 40 });
    expect(world.done().at(-1)).toBe("wacid.1 terminate");
    await world.pass(HOUR);

    const line = world.runtime.phones?.lineOf(ID);
    expect((await line?.gateway.recordOf(callId))?.call).toMatchObject({ from: LAURA, to: "whatsapp" });
    const told = world.telegram.sent.map(({ text }) => text).join("\n");
    expect(told).toContain("Laura Gómez");
    expect(told).toContain("555");
  });

  it("cannot be passed to a phone, so who asks for a person leaves a message, also in office hours", async () => {
    const world = await ringing();
    await world.ring();
    const at = world.clock.now().toISOString();
    await world.tells({ type: "call_started", callId: "call_web_1", from: "", to: "", at });
    const ask = { type: "tool_requested", callId: "call_web_1", toolCallId: "t1", tool: "request_human", input: { reason: "Quiere hablar con una persona" }, transcript: [{ speaker: "caller", text: "Quiero hablar con una persona", atSeconds: 3 }] } as const;
    const told = JSON.stringify(await world.tells({ ...ask, transcript: [...ask.transcript] }));
    expect(told).toContain("nobody_is_there");
    expect(told).not.toContain("transfer_to");
  });

  it("whoever hangs up first does not break anything", async () => {
    const world = await ringing();
    await world.ring();
    expect((await world.deliverTo(world.path, world.whatsapp.hungUp("wacid.1", FROM))).status).toBe(200);
    world.whatsapp.failNext({ status: 400, body: { error: { code: 138002 } } });
    const at = world.clock.now().toISOString();
    await expect(world.tells({ type: "call_ended", callId: "call_web_1", at, endedBy: "caller", transcript: [], durationSeconds: 5 })).resolves.toEqual({});
  });
});

describe("a call by WhatsApp that is not answered", () => {
  const SAID = ["Ahora no puedo atender llamadas por aquí. Escríbeme y te ayudo."];
  const rejected = (world: Awaited<ReturnType<typeof ringing>>) => {
    expect(world.done()).toEqual(["wacid.1 reject"]);
    expect(world.whatsapp.sent.map(({ text }) => text)).toEqual(SAID);
  };

  it("because its assistant was not created", async () => {
    const world = await ringing({ agents: {} });
    await world.ring();
    rejected(world);
  });

  it("because that phone is blocked", async () => {
    const world = await ringing({ change: (file) => ({ ...file, line: { ...file.line, blocked: [LAURA] } }) });
    await world.ring();
    rejected(world);
    expect(world.retell.webCalls).toEqual([]);
  });

  it("because the minutes of the month are used up, and the calls go to a person", async () => {
    const world = await ringing();
    await world.runtime.storage.forServer(world.tenant(ID), (_, { phone }) => phone.setPassesTo("+16045550101"));
    await world.ring();
    rejected(world);
  });

  it("because of too many calls in an hour from the same phone", async () => {
    const world = await ringing({ change: (file) => ({ ...file, line: { ...file.line, maxCallsPerHour: 2 } }) });
    for (const id of ["wacid.1", "wacid.2", "wacid.3"]) await world.ring(id);
    expect(world.done().filter((one) => one.endsWith("accept") && !one.endsWith("pre_accept"))).toHaveLength(2);
    expect(world.done().at(-1)).toBe("wacid.3 reject");
  });

  it.each([500, 403])("because Retell fails with %i, and the customer hears nothing of why", async (status) => {
    const world = await ringing();
    world.retell.failNext(0, status, status, status);
    await world.ring();
    rejected(world);
  });

  it("is retried while the room of Retell is opening", async () => {
    const world = await ringing();
    world.retell.failNext(0, 503, 502);
    await world.ring();
    expect(world.done()).toEqual(["wacid.1 pre_accept", "wacid.1 accept"]);
  });
});

describe("what is not a call to this number", () => {
  it.each([
    ["an offer that is not one", (id: string) => ({ id, session: { sdp_type: "answer", sdp: "v=0" } })],
    ["a call that the business started", (id: string) => ({ id, direction: "BUSINESS_INITIATED" })],
    ["an enormous offer", (id: string) => ({ id, session: { sdp_type: "offer", sdp: "v".repeat(30_000) } })],
  ])("%s is left alone", async (_, more) => {
    const world = await ringing();
    expect((await world.deliverTo(world.path, world.whatsapp.calling("wacid.9", FROM, OFFER, more("wacid.9")))).status).toBe(200);
    expect(world.done()).toEqual([]);
  });

  it("nobody can invent one without the secret of the app", async () => {
    const world = await ringing();
    const { body, query } = world.whatsapp.calling("wacid.9", FROM, OFFER);
    expect((await world.deliverTo(world.path, { body, query, headers: { "x-hub-signature-256": `sha256=${"0".repeat(64)}` } })).status).toBe(401);
    expect(world.retell.webCalls).toEqual([]);
  });
});

describe("a new token for the number", () => {
  it("is tried before it takes the place of the old one, and can turn the calls on", async () => {
    const world = await ringing();
    const { whatsapp, runtime, connectionId } = world;
    const renew = (accessToken: string, calls = false) => renewWhatsApp(runtime, { tenantId: ID, connectionId, accessToken, calls });
    await expect(renew("a-token-that-does-not-work")).rejects.toMatchObject({ code: "unauthorized" });
    await world.ring("wacid.1");
    expect(world.done()).toContain("wacid.1 accept");

    expect(whatsapp.settings).toEqual([]);
    await renew(whatsapp.accessToken, true);
    expect(whatsapp.settings).toEqual([{ calling: { status: "ENABLED" } }]);
    await world.ring("wacid.2");
    expect(world.done()).toContain("wacid.2 accept");
    await expect(renewWhatsApp(runtime, { tenantId: ID, connectionId: "another", accessToken: whatsapp.accessToken, calls: false })).rejects.toMatchObject({ code: "not_found" });
  });
});
