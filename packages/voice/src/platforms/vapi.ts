/**
 * Vapi, without its Workflows editor, which was retired. Sources, read on 2026-12-24:
 * - Shapes of the messages, of the tools and of the HMAC credential: the types of the official package
 *   https://www.npmjs.com/package/@vapi-ai/server-sdk/v/3.0.0
 * - That every message comes inside `message`, and the answer to a tool: https://docs.vapi.ai/server-url/events
 * - The hour in the instructions: https://docs.vapi.ai/assistants/dynamic-variables
 * - What a credential signs with: https://docs.vapi.ai/server-url/server-authentication. It gives the settings and not
 *   the steps, so the first call of a real account has to prove the signature.
 */
import type { Clock, RawRequest, TranscriptTurn, VoiceEvent, VoicePlatform, VoiceToolReply } from "@ai-agents/contracts";
import { constantTimeEqual, systemClock, verifyHmac } from "@ai-agents/core";
import { z } from "zod";
import { badSignature, exportedTools, headerOf, isoTime, parametersOf, readAs, readBody } from "./shared.ts";

/** A signature over `{timestamp}.{body}`, or the older shared secret in a header. */
export type VapiAuth = { hmacSecret: string; signatureHeader?: string; timestampHeader?: string } | { sharedSecret: string };

export interface VapiOptions {
  auth: VapiAuth;
  /** The people a call can be passed to, as the name of each one and their number. */
  transfers?: Readonly<Record<string, string>>;
  /** Of the exported assistant. */
  assistantName?: string;
  /** With it, the model knows what day and what time it is there. */
  timeZone?: string;
  /** Then the call ends, whoever is speaking. */
  maxMinutes?: number;
  model?: { provider: string; model: string };
  clock?: Clock;
}

const TOLERANCE_MS = 5 * 60_000;

const phone = z.object({ number: z.string().optional() }).optional();
const spoken = z.object({ role: z.string(), message: z.string().optional(), secondsFromStart: z.number().optional() });
const artifact = z.object({ messages: z.array(spoken).optional(), recordingUrl: z.string().optional() }).optional();
const toolCall = z.object({
  id: z.string().min(1),
  function: z.object({ name: z.string().min(1), arguments: z.union([z.string(), z.record(z.string(), z.unknown())]).optional() }),
});
const messageSchema = z.object({
  type: z.string(),
  call: z.object({ id: z.string().min(1), customer: phone, phoneNumber: phone, startedAt: z.iso.datetime().optional(), endedAt: z.iso.datetime().optional() }),
  customer: phone,
  phoneNumber: phone,
  /** In milliseconds. */
  timestamp: z.number().optional(),
  status: z.string().optional(),
  toolCallList: z.array(toolCall).optional(),
  artifact,
  endedReason: z.string().optional(),
  /** In dollars. */
  cost: z.number().nonnegative().optional(),
  startedAt: z.iso.datetime().optional(),
  endedAt: z.iso.datetime().optional(),
});
type Message = z.infer<typeof messageSchema>;
const envelope = z.object({ message: messageSchema });

const transcriptOf = (messages: z.infer<typeof spoken>[]): TranscriptTurn[] => {
  const turns: TranscriptTurn[] = [];
  for (const { role, message, secondsFromStart } of messages) {
    // The others are the instructions and the tools.
    if ((role !== "bot" && role !== "user") || message === undefined || message.trim() === "") continue;
    turns.push({ speaker: role === "bot" ? "agent" : "caller", text: message, atSeconds: secondsFromStart ?? turns.at(-1)?.atSeconds ?? 0 });
  }
  return turns;
};

/** Arguments that cannot be read go as they came: the engine rejects them and the model asks again. */
const inputOf = (input: string | Record<string, unknown> | undefined): unknown => {
  if (typeof input !== "string") return input ?? {};
  try {
    return input.trim() === "" ? {} : (JSON.parse(input) as unknown);
  } catch {
    return input;
  }
};

/** A reason that is not known counts as an error, so that somebody looks at the call. */
const endedBy = (reason = ""): "caller" | "agent" | "transfer" | "error" => {
  if (/error|failed|fault/i.test(reason)) return "error";
  if (reason === "assistant-forwarded-call") return "transfer";
  if (reason.startsWith("customer-")) return "caller";
  return reason.startsWith("assistant-") || reason === "silence-timed-out" || reason === "exceeded-max-duration" || reason === "manually-canceled" ? "agent" : "error";
};

export class VapiVoice implements VoicePlatform {
  readonly name = "vapi";
  readonly #options: VapiOptions;
  readonly #clock: Clock;

  constructor(options: VapiOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  async verify({ headers, body }: RawRequest): Promise<void> {
    const { auth } = this.#options;
    if ("sharedSecret" in auth) {
      const sent = headerOf(headers, "x-vapi-secret") || headerOf(headers, "authorization").replace(/^Bearer /i, "");
      if (auth.sharedSecret === "" || !constantTimeEqual(sent, auth.sharedSecret)) throw badSignature("Vapi");
      return;
    }
    const timestamp = headerOf(headers, auth.timestampHeader ?? "x-timestamp");
    if (!/^\d{1,16}$/.test(timestamp)) throw badSignature("Vapi");
    // Seconds or milliseconds: a date in milliseconds has thirteen digits.
    const sentAt = Number(timestamp) * (timestamp.length <= 10 ? 1000 : 1);
    if (Math.abs(this.#clock.now().getTime() - sentAt) > TOLERANCE_MS) throw badSignature("Vapi");
    const payload = Buffer.concat([Buffer.from(`${timestamp}.`), body]);
    if (!verifyHmac({ payload, signature: headerOf(headers, auth.signatureHeader ?? "x-signature"), secret: auth.hmacSecret })) throw badSignature("Vapi");
  }

  parse({ body }: RawRequest): VoiceEvent[] {
    const { message } = readBody("Vapi", body, envelope);
    const { type, call } = message;
    if (type === "tool-calls") {
      const messages = message.artifact?.messages;
      // Without what was said nobody can check a yes, so it stays absent.
      const transcript = messages === undefined ? {} : { transcript: transcriptOf(messages) };
      return readAs("Vapi", message.toolCallList, z.array(toolCall).min(1)).map(({ id, function: asked }) => ({
        type: "tool_requested",
        callId: call.id,
        toolCallId: id,
        tool: asked.name,
        input: inputOf(asked.arguments),
        ...transcript,
      }));
    }
    if (type === "status-update" && message.status === "in-progress") {
      return [
        {
          type: "call_started",
          callId: call.id,
          from: message.customer?.number ?? call.customer?.number ?? "",
          to: message.phoneNumber?.number ?? call.phoneNumber?.number ?? "",
          at: call.startedAt ?? this.#timeOf(message),
        },
      ];
    }
    if (type === "end-of-call-report") {
      const startedAt = message.startedAt ?? call.startedAt;
      const at = message.endedAt ?? call.endedAt ?? this.#timeOf(message);
      const seconds = startedAt === undefined ? 0 : Math.max(0, Math.round((Date.parse(at) - Date.parse(startedAt)) / 1000));
      const recordingUrl = message.artifact?.recordingUrl;
      return [
        {
          type: "call_ended",
          callId: call.id,
          at,
          endedBy: endedBy(message.endedReason),
          transcript: transcriptOf(message.artifact?.messages ?? []),
          durationSeconds: seconds,
          ...(recordingUrl === undefined ? {} : { recordingUrl }),
          ...(message.cost === undefined ? {} : { costUsd: message.cost }),
        },
      ];
    }
    return [];
  }

  #timeOf({ timestamp }: Message): string {
    return isoTime(timestamp ?? this.#clock.now().getTime());
  }

  /** Vapi reads `result` as text. What the model needs besides the words goes inside it. */
  formatToolReply(replies: readonly VoiceToolReply[]): { results: unknown[] } {
    return {
      results: replies.map(({ toolCallId, tool, speech, data, transferTo, endCall }) => {
        const contact = Object.entries(this.#options.transfers ?? {}).find(([, number]) => number === transferTo)?.[0];
        const then =
          transferTo !== undefined
            ? contact === undefined
              ? "You cannot pass this call. Take a message."
              : `Say it, then transfer the call to ${contact}.`
            : endCall === true
              ? "Say it, then end the call."
              : undefined;
        return { toolCallId, name: tool ?? "", result: JSON.stringify({ say: speech, ...(data === undefined ? {} : { data }), ...(then === undefined ? {} : { then }) }) };
      }),
    };
  }

  /**
   * The body of `POST /assistant`, and of the credential that signs its requests: create that one first, and its id
   * goes into the assistant. https://docs.vapi.ai/api-reference/assistants/create
   */
  exportAssistant({ systemPrompt, greeting, tools, webhookUrl }: Parameters<VoicePlatform["exportAssistant"]>[0]): unknown {
    const { auth, transfers, assistantName = "AI assistant", timeZone, maxMinutes, model } = this.#options;
    const content = timeZone === undefined ? systemPrompt : `${systemPrompt}\n\n# Now\nIt is {{"now" | date: "%A, %B %d, %Y, %I:%M %p", "${timeZone}"}}.`;
    const functions = readAs("the export", tools, exportedTools).map(({ name, description, inputSchema }) => ({ type: "function", function: { name, description, parameters: parametersOf(inputSchema) } }));
    const destinations = Object.entries(transfers ?? {}).map(([name, number]) => ({ type: "number", number, description: name }));
    const credential =
      "sharedSecret" in auth
        ? undefined
        : {
            name: `${assistantName} webhooks`,
            authenticationPlan: {
              type: "hmac",
              algorithm: "sha256",
              secretKey: "REPLACE_WITH_THE_SECRET_OF_THE_SERVER",
              signatureHeader: auth.signatureHeader ?? "x-signature",
              timestampHeader: auth.timestampHeader ?? "x-timestamp",
              includeTimestamp: true,
              payloadFormat: "{timestamp}.{body}",
              signatureEncoding: "hex",
            },
          };
    return {
      ...(credential === undefined ? {} : { credential }),
      assistant: {
        name: assistantName,
        firstMessage: greeting,
        ...(maxMinutes === undefined ? {} : { maxDurationSeconds: Math.round(maxMinutes * 60) }),
        model: {
          provider: model?.provider ?? "REPLACE_WITH_MODEL_PROVIDER",
          model: model?.model ?? "REPLACE_WITH_MODEL",
          messages: [{ role: "system", content }],
          tools: [...functions, ...(destinations.length === 0 ? [] : [{ type: "transferCall", destinations }]), { type: "endCall" }],
        },
        server: { url: webhookUrl, ...(credential === undefined ? {} : { credentialId: "REPLACE_WITH_CREDENTIAL_ID" }) },
        serverMessages: ["status-update", "tool-calls", "end-of-call-report"],
      },
    };
  }
}
