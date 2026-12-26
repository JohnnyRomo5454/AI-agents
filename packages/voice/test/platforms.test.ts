import type { VoiceEvent, VoicePlatform, VoiceToolReply } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { RetellVoice, VapiVoice } from "../src/index.ts";
import { FakeRetell, retellBody, retellSigned as signedWith, retellTranscript, voicePlatformContract } from "../src/testing/index.ts";
import { VAPI_SECRET, vapiMessage, vapiSigned } from "./fixtures/vapi.ts";
import { ASKED, bookings, createWorld, NOW, QUESTION, talk } from "./helpers.ts";

const now = Date.parse(NOW);
const RETELL_KEY = "key_of_a_fixture";
const retellSigned = (body: unknown, at: number, key = RETELL_KEY) => signedWith(body, at, key);
const transfers = { transfer_to_desk: "+15125550100", transfer_to_on_duty: "+15125550142" };
const retell = (clock = new ManualClock(NOW)) => new RetellVoice({ apiKey: RETELL_KEY, transfers, clock });
const vapi = (clock = new ManualClock(NOW)) => new VapiVoice({ auth: { hmacSecret: VAPI_SECRET }, transfers, clock });

const platforms = [
  { name: "Retell", create: () => ({ platform: retell() as VoicePlatform, signed: (event: VoiceEvent, at = now) => retellSigned(retellBody(event), at) }) },
  { name: "Vapi", create: () => ({ platform: vapi() as VoicePlatform, signed: (event: VoiceEvent, at = now) => vapiSigned(vapiMessage(event), at) }) },
];
const ended: VoiceEvent = { type: "call_ended", callId: "c1", at: NOW, endedBy: "caller", transcript: [], durationSeconds: 5 };

describe.each(platforms)("$name", ({ create }) => {
  it.each(voicePlatformContract)("$name", ({ check }) => check(create));

  it("rejects a correct signature with an old date, and one of the future", async () => {
    const { platform, signed } = create();
    await platform.verify(signed(ended, now - 4 * 60_000));
    await expect(platform.verify(signed(ended, now - 6 * 60_000))).rejects.toMatchObject({ code: "unauthorized" });
    await expect(platform.verify(signed(ended, now + 6 * 60_000))).rejects.toMatchObject({ code: "unauthorized" });
  });

  it.each(["caller", "agent", "transfer", "error"] as const)("says who ended a call: %s", (endedBy) => {
    const { platform, signed } = create();
    expect(platform.parse(signed({ ...ended, endedBy }))).toMatchObject([{ endedBy }]);
  });

  it("books after the yes, through the gateway, and tells where to pass the call", async () => {
    const world = createWorld();
    const { platform, signed } = create();
    const send = (event: VoiceEvent) => world.gateway.receive(platform, signed(event));
    const ask = (toolCallId: string, tool: string, input: object, lines: string[]) => send({ type: "tool_requested", callId: "c1", toolCallId, tool, input, transcript: talk(...lines) });

    await send({ type: "call_started", callId: "c1", from: "+15125550142", to: "+15125550100", at: NOW });
    expect(JSON.stringify(await ask("t1", "book", { time: "15:00" }, ASKED))).toContain("Do you confirm?");
    expect(bookings(world)).toBe(0);
    const yes = [...ASKED, QUESTION, "caller: Yes, please"];
    const done = await ask("t2", "confirm_action", {}, yes);
    expect(JSON.stringify(done)).toContain("It is booked at 15:00.");
    // The platform tries again: the same answer, and one booking.
    expect(await ask("t2", "confirm_action", {}, yes)).toEqual(done);
    expect(bookings(world)).toBe(1);
    expect(JSON.stringify(await ask("t3", "request_human", {}, [...yes, "caller: I want a person"]))).toContain("transfer_to_desk");
  });
});

describe("Retell", () => {
  const request = (body: unknown) => retellSigned(body, now);
  const lines = retellTranscript(talk(...ASKED));

  it("takes only a signature of its own shape, made with the key of the webhooks", async () => {
    const signed = request(retellBody(ended));
    const header = signed.headers["x-retell-signature"] ?? "";
    for (const wrong of [header.replace("v=", "t="), header.slice(0, -1), header.split(",")[1] ?? "", `${header},x`, ""]) {
      await expect(retell().verify({ ...signed, headers: { "x-retell-signature": wrong } })).rejects.toMatchObject({ code: "unauthorized" });
    }
    await expect(retell().verify(retellSigned(retellBody(ended), now, "another key"))).rejects.toMatchObject({ code: "unauthorized" });
    await retell().verify({ ...signed, headers: { "X-Retell-Signature": header } });
  });

  it("does not open the door when the key is missing", async () => {
    await expect(new RetellVoice({ apiKey: "", clock: new ManualClock(NOW) }).verify(retellSigned(retellBody(ended), now, ""))).rejects.toThrow();
  });

  it("makes an id when Retell gives none, the same for the same request and another when more was said", () => {
    const body = { name: "find_times", args: { service: "Cleaning" }, call: { call_id: "c1", transcript_object: lines } };
    const id = (one: unknown): unknown => (retell().parse(request(one))[0] as Extract<VoiceEvent, { type: "tool_requested" }>).toolCallId;
    expect(id(body)).toBe(id(body));
    expect(id(body)).toMatch(/^retell_[0-9a-f]{24}$/);
    expect(id({ ...body, args: { service: "Repair" } })).not.toBe(id(body));
    expect(id({ ...body, call: { call_id: "c1", transcript_object: [...lines, ...retellTranscript(talk("caller: And again"))] } })).not.toBe(id(body));
  });

  it("takes the id of the request that has no result yet", () => {
    const invoked = (tool_call_id: string) => ({ role: "tool_call_invocation", tool_call_id, name: "find_times", arguments: "{}" });
    const [event] = retell().parse(request({ name: "find_times", args: {}, call: { call_id: "c1", transcript_with_tool_calls: [invoked("first"), { role: "tool_call_result", tool_call_id: "first" }, invoked("second")] } }));
    expect(event).toMatchObject({ toolCallId: "second" });
    expect(event).not.toHaveProperty("transcript");
  });

  it("leaves out of the transcript the person who took a transferred call", () => {
    const [event] = retell().parse(request({ event: "call_ended", call: { call_id: "c1", end_timestamp: now, transcript_object: [...lines, { role: "transfer_target", content: "Yes, go ahead" }] } }));
    expect(event).toMatchObject({ transcript: talk(...ASKED).map(({ speaker, text }) => ({ speaker, text })), endedBy: "error", durationSeconds: 0 });
  });

  it("reads who calls before the call is answered, and can say no", async () => {
    const fake = new FakeRetell({ apiKey: RETELL_KEY });
    const asked = fake.incoming("+15125550142", "+15125550100", new Date(now));
    await retell().verify(asked);
    expect(retell().parseIncoming(asked)).toEqual({ from: "+15125550142", to: "+15125550100" });
    expect(retell().parseIncoming(fake.incoming("", "+15125550100", new Date(now))).from).toBe("");
    expect(() => retell().parseIncoming(request({ event: "call_started", call: {} }))).toThrow(expect.objectContaining({ code: "invalid_input" }));
    expect(retell().formatIncomingReply({ accept: false })).toEqual({ call_inbound: { reject: true } });
    expect(retell().formatIncomingReply({ accept: true })).toEqual({ call_inbound: {} });
  });

  it("says nothing about the events that change nothing", () => {
    expect(retell().parse(request({ event: "call_analyzed", call: { call_id: "c1" } }))).toEqual([]);
  });

  it("does not quote the body in an error", () => {
    const read = () => retell().parse(request({ event: "call_started", call: { call_id: "c1", from_number: "+15125550142", start_timestamp: "soon" } }));
    expect(read).toThrow("not valid at call.start_timestamp");
    expect(read).not.toThrow("5125550142");
  });

  it("names the tool of the transfer, and never a number that it was not given", () => {
    const reply: VoiceToolReply = { toolCallId: "t1", speech: "One moment", transferTo: "+15125550142" };
    expect(retell().formatToolReply([reply])).toEqual({ tool_call_id: "t1", result: "One moment", then: "Say the result, then use transfer_to_on_duty." });
    expect(retell().formatToolReply([{ ...reply, transferTo: "+15125550199" }])).toMatchObject({ then: "You cannot pass this call. Take a message." });
    expect(retell().formatToolReply([{ toolCallId: "t1", speech: "Goodbye", endCall: true }])).toMatchObject({ then: "Say the result, then use hang_up." });
  });
});

describe("Vapi", () => {
  const request = (message: object) => vapiSigned({ call: { id: "c1" }, ...message }, now);

  it("takes a date in seconds too", async () => {
    await vapi().verify(vapiSigned(vapiMessage(ended), Math.floor(now / 1000)));
  });

  it("takes the shared secret of the older way, in either header", async () => {
    const platform = new VapiVoice({ auth: { sharedSecret: "shared" } });
    const unsigned = { body: Buffer.from("{}"), query: {} };
    await platform.verify({ ...unsigned, headers: { "x-vapi-secret": "shared" } });
    await platform.verify({ ...unsigned, headers: { Authorization: "Bearer shared" } });
    await expect(platform.verify({ ...unsigned, headers: { "x-vapi-secret": "other" } })).rejects.toMatchObject({ code: "unauthorized" });
    await expect(new VapiVoice({ auth: { sharedSecret: "" } }).verify({ ...unsigned, headers: {} })).rejects.toMatchObject({ code: "unauthorized" });
  });

  it.each([
    ['{"when":"mañana 😀"}', { when: "mañana 😀" }],
    [{ when: "today" }, { when: "today" }],
    ["", {}],
    ['{"when":', '{"when":'],
  ])("reads the arguments %o", (given, input) => {
    expect(vapi().parse(request({ type: "tool-calls", toolCallList: [{ id: "t1", function: { name: "find_times", arguments: given } }] }))).toMatchObject([{ input }]);
  });

  it("reads every request of one message, without a transcript when none came", () => {
    const asked = (id: string) => ({ id, function: { name: "find_times", arguments: "{}" } });
    const events = vapi().parse(request({ type: "tool-calls", toolCallList: [asked("t1"), asked("t2")] }));
    expect(events.map((event) => (event.type === "tool_requested" ? event.toolCallId : ""))).toEqual(["t1", "t2"]);
    expect(events[0]).not.toHaveProperty("transcript");
  });

  it("uses its own clock for a call without any time", () => {
    expect(vapi().parse(request({ type: "status-update", status: "in-progress" }))).toEqual([{ type: "call_started", callId: "c1", from: "", to: "", at: NOW }]);
  });

  it("says nothing about the other messages, the end of a status included", () => {
    expect(vapi().parse(request({ type: "status-update", status: "ended" }))).toEqual([]);
    expect(vapi().parse(request({ type: "speech-update" }))).toEqual([]);
  });

  it("answers each request with its id, its name and text", () => {
    const { results } = vapi().formatToolReply([{ toolCallId: "t1", tool: "find_times", speech: "At three", data: { status: "done" }, transferTo: "+15125550100" }]);
    expect(results).toEqual([{ toolCallId: "t1", name: "find_times", result: JSON.stringify({ say: "At three", data: { status: "done" }, then: "Say it, then transfer the call to transfer_to_desk." }) }]);
  });
});

describe("the exported configuration", () => {
  const input = {
    systemPrompt: "You are an AI assistant.",
    greeting: "Hi, I am the AI assistant.",
    tools: [{ name: "find_times", description: "Free times", inputSchema: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", properties: { service: { type: "string" } } } }],
    webhookUrl: "https://agents.example.test/voice",
  };
  const parameters = { type: "object", properties: { service: { type: "string" } } };

  it("is for Retell the model with its tools, and the agent that uses it", () => {
    expect(retell().exportAssistant(input)).toMatchObject({
      llm: {
        general_prompt: input.systemPrompt,
        begin_message: input.greeting,
        general_tools: [
          { type: "custom", name: "find_times", url: input.webhookUrl, args_at_root: false, parameters },
          { type: "transfer_call", name: "transfer_to_desk", transfer_destination: { type: "predefined", number: "+15125550100" } },
          { type: "transfer_call", name: "transfer_to_on_duty" },
          { type: "end_call", name: "hang_up" },
        ],
      },
      agent: { webhook_url: input.webhookUrl, webhook_events: ["call_started", "call_ended"], language: "en-US", voice_id: "REPLACE_WITH_VOICE_ID" },
    });
  });

  it("is for Vapi the assistant and the credential that signs, without any secret", () => {
    const exported = vapi().exportAssistant(input);
    expect(exported).toMatchObject({
      credential: { authenticationPlan: { type: "hmac", signatureHeader: "x-signature", timestampHeader: "x-timestamp", payloadFormat: "{timestamp}.{body}" } },
      assistant: {
        firstMessage: input.greeting,
        model: { tools: [{ type: "function", function: { name: "find_times", parameters } }, { type: "transferCall", destinations: [{ number: "+15125550100" }, { number: "+15125550142" }] }, { type: "endCall" }] },
        server: { url: input.webhookUrl, credentialId: "REPLACE_WITH_CREDENTIAL_ID" },
        serverMessages: ["status-update", "tool-calls", "end-of-call-report"],
      },
    });
    expect(JSON.stringify(exported)).not.toContain(VAPI_SECRET);
  });

  it("tells the model what time it is there, and ends a call that nobody hangs up", () => {
    const agent = { name: "Arce", timeZone: "America/Vancouver", maxMinutes: 10, keywords: ["Arce"], model: "tell-1", keepDays: 90 };
    expect(new RetellVoice({ apiKey: "", agent }).exportAssistant(input)).toMatchObject({
      llm: { general_prompt: "You are an AI assistant.\n\n# Now\nIt is {{current_time_America/Vancouver}}.", start_speaker: "agent", model_config: { type: "cascading", primary: { model: "tell-1" } } },
      agent: { agent_name: "Arce", timezone: "America/Vancouver", max_call_duration_ms: 600_000, end_call_after_silence_ms: 30_000, boosted_keywords: ["Arce"], data_storage_retention_days: 90 },
    });
    const vapiAgent = new VapiVoice({ auth: { sharedSecret: "s" }, timeZone: "America/Vancouver", maxMinutes: 10 }).exportAssistant(input) as { assistant: { maxDurationSeconds: number; model: { messages: { content: string }[] } } };
    expect(vapiAgent.assistant.maxDurationSeconds).toBe(600);
    expect(vapiAgent.assistant.model.messages[0]?.content).toContain('{{"now" | date: "%A, %B %d, %Y, %I:%M %p", "America/Vancouver"}}');
  });

  it("refuses tools that are not tools", () => {
    expect(() => retell().exportAssistant({ ...input, tools: [{ title: "no" }] })).toThrow(expect.objectContaining({ code: "invalid_input" }));
  });
});
