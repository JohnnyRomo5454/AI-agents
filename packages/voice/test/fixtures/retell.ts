/**
 * What Retell would send. Built by hand, no request here was recorded from Retell.
 * - The signature is made as `lib/webhook_auth.js` of https://www.npmjs.com/package/retell-sdk/v/6.2.31 checks it.
 * - The `call` object follows the types of that package.
 * - The bodies around it: https://docs.retellai.com/build/single-multi-prompt/custom-function and
 *   https://docs.retellai.com/features/webhook
 */
import { createHmac } from "node:crypto";
import type { RawRequest, TranscriptTurn, VoiceEvent } from "@ai-agents/contracts";

export const RETELL_KEY = "key_of_a_fixture";

export function retellSigned(body: unknown, at: number, key = RETELL_KEY): RawRequest {
  const bytes = Buffer.from(JSON.stringify(body));
  const digest = createHmac("sha256", key).update(bytes).update(String(at)).digest("hex");
  return { headers: { "x-retell-signature": `v=${at},d=${digest}` }, body: bytes, query: {} };
}

export const retellTranscript = (turns: readonly TranscriptTurn[]) =>
  turns.map(({ speaker, text, atSeconds }) => ({ role: speaker === "agent" ? "agent" : "user", content: text, words: [{ word: text.split(" ")[0], start: atSeconds, end: atSeconds + 0.4 }] }));

const REASONS = { caller: "user_hangup", agent: "agent_hangup", transfer: "call_transfer", error: "error_unknown" };

export function retellBody(event: VoiceEvent): unknown {
  if (event.type === "tool_requested") {
    const args = event.input as Record<string, unknown>;
    return {
      name: event.tool,
      args,
      call: {
        call_id: event.callId,
        transcript_object: retellTranscript(event.transcript ?? []),
        transcript_with_tool_calls: [...retellTranscript(event.transcript ?? []), { role: "tool_call_invocation", tool_call_id: event.toolCallId, name: event.tool, arguments: JSON.stringify(args) }],
      },
    };
  }
  if (event.type === "call_started") {
    return { event: "call_started", call: { call_id: event.callId, ...(event.from === "" ? {} : { from_number: event.from }), to_number: event.to, direction: "inbound", start_timestamp: Date.parse(event.at) } };
  }
  const end = Date.parse(event.at);
  return {
    event: "call_ended",
    call: {
      call_id: event.callId,
      start_timestamp: end - event.durationSeconds * 1000,
      end_timestamp: end,
      duration_ms: event.durationSeconds * 1000,
      disconnection_reason: REASONS[event.endedBy],
      transcript_object: retellTranscript(event.transcript),
      ...(event.costUsd === undefined ? {} : { call_cost: { combined_cost: event.costUsd * 100, product_costs: [], total_duration_seconds: event.durationSeconds, total_duration_unit_price: 0 } }),
    },
  };
}
