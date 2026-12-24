/** What the review of queue 11 tried that the queue had not. */
import { ManualClock } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { VapiVoice } from "../src/index.ts";
import { VAPI_SECRET, vapiMessage, vapiMessages, vapiSigned } from "./fixtures/vapi.ts";
import { ASKED, bookings, createWorld, NOW, QUESTION, talk } from "./helpers.ts";

const platform = new VapiVoice({ auth: { hmacSecret: VAPI_SECRET }, clock: new ManualClock(NOW) });
const signed = (message: unknown) => vapiSigned(message, Date.parse(NOW));
const asked = (id: string, name: string, input: object) => ({ id, type: "function", function: { name, arguments: JSON.stringify(input) } });

describe("review of queue 11: voice", () => {
  it("does not take the yes that comes in the same message as the request", async () => {
    const world = createWorld();
    const message = { type: "tool-calls", call: { id: "c1" }, toolCallList: [asked("t1", "book", { time: "15:00" }), asked("t2", "confirm_action", {})], artifact: { messages: vapiMessages(talk(...ASKED, "caller: Yes, yes")) } };
    await world.gateway.receive(platform, signed(message));
    expect(bookings(world)).toBe(0);
  });

  it("books once when the end of the call arrives twice and before its start", async () => {
    const world = createWorld();
    const yes = talk(...ASKED, QUESTION, "caller: Yes, please");
    const end = signed(vapiMessage({ type: "call_ended", callId: "c1", at: NOW, endedBy: "caller", transcript: yes, durationSeconds: 40 }));
    const send = (message: unknown) => world.gateway.receive(platform, signed(message));
    await send(vapiMessage({ type: "tool_requested", callId: "c1", toolCallId: "t1", tool: "book", input: { time: "15:00" }, transcript: talk(...ASKED) }));
    await send(vapiMessage({ type: "tool_requested", callId: "c1", toolCallId: "t2", tool: "confirm_action", input: {}, transcript: yes }));
    await world.gateway.receive(platform, end);
    await world.gateway.receive(platform, end);
    await send(vapiMessage({ type: "call_started", callId: "c1", from: "+15125550142", to: "+15125550100", at: NOW }));
    await world.gateway.idle();
    expect(bookings(world)).toBe(1);
  });

  it("keeps a yes said in Spanish with its accents, through the whole webhook", async () => {
    const [event] = platform.parse(signed(vapiMessage({ type: "tool_requested", callId: "c1", toolCallId: "t1", tool: "confirm_action", input: {}, transcript: talk("agent: ¿Confirmas?", "caller: Sí, así está bien 👍") })));
    expect(event).toMatchObject({ transcript: [{ text: "¿Confirmas?" }, { speaker: "caller", text: "Sí, así está bien 👍" }] });
  });
});
