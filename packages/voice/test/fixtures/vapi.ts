/**
 * What Vapi would send. Built by hand, no request here was recorded from Vapi.
 * - The messages follow the types of https://www.npmjs.com/package/@vapi-ai/server-sdk/v/3.0.0
 * - The `message` around them and the signature: https://docs.vapi.ai/server-url/events and
 *   https://docs.vapi.ai/server-url/server-authentication
 */
import { createHmac } from "node:crypto";
import type { RawRequest, TranscriptTurn, VoiceEvent } from "@ai-agents/contracts";

export const VAPI_SECRET = "secret_of_a_fixture";

export function vapiSigned(message: unknown, at: number, secret = VAPI_SECRET): RawRequest {
  const bytes = Buffer.from(JSON.stringify({ message }));
  const digest = createHmac("sha256", secret).update(`${at}.`).update(bytes).digest("hex");
  return { headers: { "x-signature": digest, "x-timestamp": String(at) }, body: bytes, query: {} };
}

export const vapiMessages = (turns: readonly TranscriptTurn[]) => [
  { role: "system", message: "You are an AI assistant.", secondsFromStart: 0 },
  ...turns.map(({ speaker, text, atSeconds }) => ({ role: speaker === "agent" ? "bot" : "user", message: text, secondsFromStart: atSeconds })),
];

const REASONS = { caller: "customer-ended-call", agent: "assistant-ended-call", transfer: "assistant-forwarded-call", error: "pipeline-error-openai-llm-failed" };

export function vapiMessage(event: VoiceEvent): unknown {
  if (event.type === "tool_requested") {
    return {
      type: "tool-calls",
      call: { id: event.callId },
      toolCallList: [{ id: event.toolCallId, type: "function", function: { name: event.tool, arguments: JSON.stringify(event.input) } }],
      artifact: { messages: vapiMessages(event.transcript ?? []) },
    };
  }
  if (event.type === "call_started") {
    return {
      type: "status-update",
      status: "in-progress",
      call: { id: event.callId, startedAt: event.at },
      customer: event.from === "" ? {} : { number: event.from },
      phoneNumber: { number: event.to },
    };
  }
  return {
    type: "end-of-call-report",
    call: { id: event.callId },
    endedReason: REASONS[event.endedBy],
    startedAt: new Date(Date.parse(event.at) - event.durationSeconds * 1000).toISOString(),
    endedAt: event.at,
    ...(event.costUsd === undefined ? {} : { cost: event.costUsd }),
    artifact: { messages: vapiMessages(event.transcript) },
  };
}
