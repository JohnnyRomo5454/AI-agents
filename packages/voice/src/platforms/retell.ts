/**
 * Retell. Sources, read on 2026-12-24 and 2026-12-26:
 * - Signature: verified against `lib/webhook_auth.js` of the official package https://www.npmjs.com/package/retell-sdk/v/6.2.32
 * - Call object and configuration: the types of the same package.
 * - Bodies of a custom function and of the webhooks, which can arrive more than once:
 *   https://docs.retellai.com/build/single-multi-prompt/custom-function and https://docs.retellai.com/features/webhook
 * - What `{{current_time_…}}` becomes in the instructions: https://docs.retellai.com/build/dynamic-variables
 * - What a number asks before the call is answered: https://docs.retellai.com/features/inbound-call-webhook
 */
import { createHash } from "node:crypto";
import type { Clock, RawRequest, TranscriptTurn, VoiceEvent, VoicePlatform, VoiceToolReply } from "@ai-agents/contracts";
import { systemClock, verifyHmac } from "@ai-agents/core";
import { z } from "zod";
import { BY_WHATSAPP } from "../whatsapp.ts";
import { badSignature, exportedTools, headerOf, isoTime, parametersOf, readAs, readBody } from "./shared.ts";

export interface RetellOptions {
  /** The API key that Retell marks as the one of the webhooks. */
  apiKey: string;
  /**
   * The people a call can be passed to, as the name of each transfer tool and its number.
   * The model picks a name; the number is fixed here.
   */
  transfers?: Readonly<Record<string, string>>;
  /** Of the exported agent. */
  language?: readonly string[];
  voiceId?: string;
  /** From 0, always the same, to 2, very expressive. Without it, the one of Retell: 1. */
  voiceTemperature?: number;
  agent?: RetellAgentOptions;
  clock?: Clock;
}

export interface RetellAgentOptions {
  /** Only for the console of Retell. */
  name?: string;
  /** With it, the model knows what day and what time it is there. */
  timeZone?: string;
  /** Then the call ends, whoever is speaking: nobody pays for a call that was forgotten. */
  maxMinutes?: number;
  /** Names that the transcription should expect: the business, its services, its streets. */
  keywords?: readonly string[];
  /** One of the models of Retell. Without it, the one that Retell gives. */
  model?: string;
  /** Days after which Retell deletes its copy of the call. */
  keepDays?: number;
}

const SIGNATURE = /^v=(\d{1,16}),d=([0-9a-f]{64})$/;
/** The one of the official package. */
const TOLERANCE_MS = 5 * 60_000;
/** Its own name: an agent can have a tool `end_call` that writes down why it ended. */
const HANG_UP = "hang_up";
/** The gateway answers in less than 3 seconds, and the same request twice is one. */
const TOOL_TIMEOUT_MS = 8000;
/** Nobody speaks: it asks once, and then hangs up. The least that Retell takes is 10 seconds. */
const SILENCE_MS = 30_000;

const utterance = z.object({ role: z.string(), content: z.string().optional(), words: z.array(z.object({ start: z.number().optional() })).optional() });
const invocation = z.object({ role: z.string(), name: z.string().optional(), arguments: z.string().optional(), tool_call_id: z.string().optional() });
const callSchema = z.object({
  call_id: z.string().min(1),
  /** Written by us when the call was created. Retell signs it with the rest. */
  metadata: z.record(z.string(), z.unknown()).optional().catch(undefined),
  from_number: z.string().optional(),
  to_number: z.string().optional(),
  start_timestamp: z.number().optional(),
  end_timestamp: z.number().optional(),
  duration_ms: z.number().optional(),
  recording_url: z.string().optional(),
  disconnection_reason: z.string().optional(),
  /** In cents. The types do not say whether it is already there when a call ends. */
  call_cost: z.object({ combined_cost: z.number().nonnegative() }).optional(),
  transcript_object: z.array(utterance).optional(),
  transcript_with_tool_calls: z.array(invocation).optional(),
});
type Call = z.infer<typeof callSchema>;
const webhook = z.object({ event: z.string(), call: callSchema });
const incoming = z.object({ event: z.literal("call_inbound"), call_inbound: z.object({ from_number: z.string().optional(), to_number: z.string().optional() }) });
const customFunction = z.object({ name: z.string().min(1), args: z.record(z.string(), z.unknown()).default({}), call: callSchema });

const ofWhatsApp = z.object({ channel: z.literal("whatsapp"), from: z.string(), whatsapp_call: z.string().min(1), connection: z.string().min(1) });

/** A call by WhatsApp has no number of its own: who calls is in what we wrote. */
function endsOf({ from_number: from = "", to_number: to = "", metadata }: Call): { from: string; to: string } {
  const whatsapp = ofWhatsApp.safeParse(metadata);
  return whatsapp.success ? { from: whatsapp.data.from, to: BY_WHATSAPP } : { from, to };
}

const transcriptOf = (call: Call): TranscriptTurn[] | undefined => {
  if (call.transcript_object === undefined) return undefined;
  const turns: TranscriptTurn[] = [];
  for (const { role, content, words } of call.transcript_object) {
    // `transfer_target` is the person who took the call: what they say is not of the caller.
    if ((role !== "agent" && role !== "user") || content === undefined || content.trim() === "") continue;
    turns.push({ speaker: role === "agent" ? "agent" : "caller", text: content, atSeconds: words?.[0]?.start ?? turns.at(-1)?.atSeconds ?? 0 });
  }
  return turns;
};

const sameArguments = (text: string | undefined, args: Record<string, unknown>): boolean => {
  try {
    return JSON.stringify(JSON.parse(text ?? "{}")) === JSON.stringify(args);
  } catch {
    return false;
  }
};

/**
 * The id of the request. Retell lists it among what was said; when it does not, one is made from the call, the request
 * and what had been said, which is the same when Retell sends the same body again.
 */
function toolCallIdOf(call: Call, name: string, args: Record<string, unknown>): string {
  const said = call.transcript_with_tool_calls ?? [];
  const answered = new Set(said.filter(({ role }) => role === "tool_call_result").map(({ tool_call_id }) => tool_call_id));
  const listed = said.findLast((one) => one.role === "tool_call_invocation" && one.name === name && !answered.has(one.tool_call_id) && sameArguments(one.arguments, args));
  if (listed?.tool_call_id !== undefined) return listed.tool_call_id;
  const moment = JSON.stringify([call.call_id, name, args, call.transcript_object?.map(({ role, content }) => [role, content]) ?? []]);
  return `retell_${createHash("sha256").update(moment).digest("hex").slice(0, 24)}`;
}

const ENDED_BY_CALLER = new Set(["user_hangup", "user_declined", "user_requested_dnc", "user_requested_callback"]);
const ENDED_BY_TRANSFER = new Set(["call_transfer", "transfer_bridged"]);
const ENDED_BY_AGENT = new Set(["agent_hangup", "inactivity", "max_duration_reached", "voicemail_reached", "ivr_reached", "manual_stopped", "call_take_over", "transfer_cancelled", "scam_detected"]);

/** A reason that is not known counts as an error, so that somebody looks at the call. */
const endedBy = (reason = ""): "caller" | "agent" | "transfer" | "error" =>
  ENDED_BY_CALLER.has(reason) ? "caller" : ENDED_BY_TRANSFER.has(reason) ? "transfer" : ENDED_BY_AGENT.has(reason) ? "agent" : "error";

export class RetellVoice implements VoicePlatform {
  readonly name = "retell";
  readonly #options: RetellOptions;

  constructor(options: RetellOptions) {
    this.#options = options;
  }

  async verify({ headers, body }: RawRequest): Promise<void> {
    const [, timestamp, digest] = SIGNATURE.exec(headerOf(headers, "x-retell-signature")) ?? [];
    if (timestamp === undefined || digest === undefined) throw badSignature("Retell");
    const now = (this.#options.clock ?? systemClock).now().getTime();
    if (Math.abs(now - Number(timestamp)) > TOLERANCE_MS) throw badSignature("Retell");
    if (!verifyHmac({ payload: Buffer.concat([body, Buffer.from(timestamp)]), signature: digest, secret: this.#options.apiKey })) throw badSignature("Retell");
  }

  parse({ body }: RawRequest): VoiceEvent[] {
    const read = readBody("Retell", body, z.record(z.string(), z.unknown()));
    if (!("event" in read)) {
      const { name, args, call } = readAs("Retell", read, customFunction);
      const transcript = transcriptOf(call);
      return [{ type: "tool_requested", callId: call.call_id, toolCallId: toolCallIdOf(call, name, args), tool: name, input: args, ...(transcript === undefined ? {} : { transcript }) }];
    }

    const { event, call } = readAs("Retell", read, webhook);
    const { call_id: callId, start_timestamp: started, end_timestamp: ended } = call;
    if (event === "call_started") {
      const at = readAs("Retell", started, z.number());
      return [{ type: "call_started", callId, ...endsOf(call), at: isoTime(at) }];
    }
    if (event === "call_ended") {
      const at = readAs("Retell", ended ?? started, z.number());
      const milliseconds = call.duration_ms ?? at - (started ?? at);
      return [
        {
          type: "call_ended",
          callId,
          at: isoTime(at),
          endedBy: endedBy(call.disconnection_reason),
          transcript: transcriptOf(call) ?? [],
          durationSeconds: Math.max(0, Math.round(milliseconds / 1000)),
          ...(call.recording_url === undefined ? {} : { recordingUrl: call.recording_url }),
          ...(call.call_cost === undefined ? {} : { costUsd: call.call_cost.combined_cost / 100 }),
        },
      ];
    }
    // `call_analyzed` and the others tell nothing that changes the record.
    return [];
  }

  /** The call of WhatsApp that has just ended here, to end it there too. */
  endedByWhatsApp({ body }: RawRequest): { callId: string; connectionId: string } | undefined {
    const read = webhook.safeParse(readBody("Retell", body, z.record(z.string(), z.unknown())));
    const whatsapp = read.success && read.data.event === "call_ended" ? ofWhatsApp.safeParse(read.data.call.metadata) : undefined;
    return whatsapp?.success === true ? { callId: whatsapp.data.whatsapp_call, connectionId: whatsapp.data.connection } : undefined;
  }

  /** A number can ask before each call: `inbound_webhook_url`. It waits 10 seconds, and then the assistant answers. */
  parseIncoming({ body }: RawRequest): { from: string; to: string } {
    const { call_inbound: call } = readBody("Retell", body, incoming);
    return { from: call.from_number ?? "", to: call.to_number ?? "" };
  }
  formatIncomingReply({ accept }: { accept: boolean }): unknown {
    return { call_inbound: accept ? {} : { reject: true } };
  }

  /** Retell asks for one function at a time, and its model reads the whole answer. */
  formatToolReply(replies: readonly VoiceToolReply[]): unknown {
    const [first, ...rest] = replies.map((reply) => this.#told(reply));
    return rest.length === 0 ? (first ?? {}) : { results: [first, ...rest] };
  }

  #told({ toolCallId, speech, data, transferTo, endCall }: VoiceToolReply): Record<string, unknown> {
    const told = { tool_call_id: toolCallId, result: speech, ...(data === undefined ? {} : { data }) };
    if (transferTo !== undefined) {
      const tool = Object.entries(this.#options.transfers ?? {}).find(([, number]) => number === transferTo)?.[0];
      return { ...told, then: tool === undefined ? "You cannot pass this call. Take a message." : `Say the result, then use ${tool}.` };
    }
    return endCall === true ? { ...told, then: `Say the result, then use ${HANG_UP}.` } : told;
  }

  /**
   * The two bodies of the API: `create-retell-llm` first, and its `llm_id` goes into `create-agent`.
   * https://docs.retellai.com/api-references/create-retell-llm
   */
  exportAssistant({ systemPrompt, greeting, tools, webhookUrl }: Parameters<VoicePlatform["exportAssistant"]>[0]): unknown {
    const functions = readAs("the export", tools, exportedTools).map(({ name, description, inputSchema }) => ({
      type: "custom",
      name,
      description,
      url: webhookUrl,
      parameters: parametersOf(inputSchema),
      args_at_root: false,
      speak_during_execution: false,
      speak_after_execution: true,
      timeout_ms: TOOL_TIMEOUT_MS,
      max_retry: 1,
    }));
    const transfers = Object.entries(this.#options.transfers ?? {}).map(([name, number]) => ({
      type: "transfer_call",
      name,
      description: "Pass the call to a person. Only when a tool result tells you to use this one.",
      transfer_destination: { type: "predefined", number },
      transfer_option: { type: "cold_transfer" },
    }));
    const { language = ["en-US"], agent = {} } = this.#options;
    const { name, timeZone, maxMinutes, keywords = [], model, keepDays } = agent;
    return {
      llm: {
        ...(model === undefined ? {} : { model_config: { type: "cascading", primary: { model } } }),
        general_prompt: timeZone === undefined ? systemPrompt : `${systemPrompt}\n\n# Now\nIt is {{current_time_${timeZone}}}.`,
        start_speaker: "agent",
        begin_message: greeting,
        general_tools: [...functions, ...transfers, { type: "end_call", name: HANG_UP, description: "Hang up. Only when a tool result tells you to, or after the caller says goodbye." }],
      },
      agent: {
        ...(name === undefined ? {} : { agent_name: name }),
        response_engine: { type: "retell-llm", llm_id: "REPLACE_WITH_LLM_ID" },
        voice_id: this.#options.voiceId ?? "REPLACE_WITH_VOICE_ID",
        ...(this.#options.voiceTemperature === undefined ? {} : { voice_temperature: this.#options.voiceTemperature }),
        language: language.length === 1 ? language[0] : language,
        ...(timeZone === undefined ? {} : { timezone: timeZone }),
        ...(maxMinutes === undefined ? {} : { max_call_duration_ms: Math.round(maxMinutes * 60_000) }),
        end_call_after_silence_ms: SILENCE_MS,
        ...(keywords.length === 0 ? {} : { boosted_keywords: [...keywords] }),
        ...(keepDays === undefined ? {} : { data_storage_retention_days: keepDays }),
        webhook_url: webhookUrl,
        webhook_events: ["call_started", "call_ended"],
      },
    };
  }
}
