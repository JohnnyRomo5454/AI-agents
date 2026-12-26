import assert from "node:assert/strict";
import { AppError, type RawRequest, type VoiceEvent, type VoicePlatform } from "@ai-agents/contracts";

export interface PlatformSetup {
  platform: VoicePlatform;
  /** The request in which the platform would send that event, signed. From a recorded answer, in a real one. */
  signed: (event: VoiceEvent) => RawRequest;
}
export interface PlatformCase {
  name: string;
  check: (create: () => PlatformSetup) => Promise<void>;
}

const AT = "2026-07-20T15:00:00.000Z";
const transcript = [
  { speaker: "agent" as const, text: "Hola, soy el asistente de IA", atSeconds: 0 },
  { speaker: "caller" as const, text: "¿Tienen hora mañana? 😀", atSeconds: 3.5 },
];
const events: Record<string, VoiceEvent> = {
  "the start of a call": { type: "call_started", callId: "c1", from: "+15125550142", to: "+15125550100", at: AT },
  "a hidden number": { type: "call_started", callId: "c1", from: "", to: "+15125550100", at: AT },
  "a request with what was said": { type: "tool_requested", callId: "c1", toolCallId: "t1", tool: "find_times", input: { service: "Limpieza", when: "mañana" }, transcript },
  "a request without input": { type: "tool_requested", callId: "c1", toolCallId: "t2", tool: "confirm_action", input: {}, transcript },
  "the end of a call": { type: "call_ended", callId: "c1", at: AT, endedBy: "caller", transcript, durationSeconds: 61 },
  "what a call cost": { type: "call_ended", callId: "c1", at: AT, endedBy: "caller", transcript, durationSeconds: 120, costUsd: 0.25 },
};
const fails = (work: () => unknown, code: string): Promise<void> => assert.rejects(async () => void (await work()), (error) => error instanceof AppError && error.code === code);

export const voicePlatformContract: readonly PlatformCase[] = [
  ...Object.entries(events).map(([name, event]): PlatformCase => ({
    name: `reads ${name}`,
    check: async (create) => {
      const { platform, signed } = create();
      const request = signed(event);
      await platform.verify(request);
      assert.deepEqual(platform.parse(request), [event]);
    },
  })),
  {
    name: "rejects what is not signed, or was changed",
    check: async (create) => {
      const { platform, signed } = create();
      const request = signed(events["the end of a call"] as VoiceEvent);
      await fails(() => platform.verify({ ...request, headers: {} }), "unauthorized");
      // Every platform names the call in its body.
      const original = Buffer.from(request.body).toString("utf8");
      const body = Buffer.from(original.replace("c1", "c2"));
      assert.notEqual(body.toString("utf8"), original);
      await fails(() => platform.verify({ ...request, body }), "unauthorized");
    },
  },
  {
    name: "says that a body is not valid, instead of breaking",
    check: async (create) => {
      const { platform } = create();
      for (const body of ["", "{", "[]", "null", '{"events":[{"type":"call_ended"}]}']) await fails(() => platform.parse({ headers: {}, query: {}, body: Buffer.from(body) }), "invalid_input");
    },
  },
  {
    name: "answers each request with its id and its words",
    check: async (create) => {
      const body = JSON.stringify(create().platform.formatToolReply([{ toolCallId: "t1", speech: "One moment" }, { toolCallId: "t2", speech: "Mañana a las tres" }]));
      for (const part of ["t1", "One moment", "t2", "Mañana a las tres"]) assert.ok(body.includes(part), `${part} must be in the answer`);
    },
  },
];
