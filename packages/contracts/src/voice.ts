import type { RawRequest } from "./channel.ts";
import type { Timestamp } from "./common.ts";

/**
 * The voice platform (Retell, Vapi) handles audio, turns and telephony.
 * We own the business side: what the caller may do, the tools, the record and the handoff.
 * Inbound calls only. Outbound AI calls need prior consent and are out of scope.
 */
export type VoiceEvent =
  | { type: "call_started"; callId: string; from: string; to: string; at: Timestamp }
  | { type: "tool_requested"; callId: string; toolCallId: string; tool: string; input: unknown }
  | {
      type: "call_ended";
      callId: string;
      at: Timestamp;
      endedBy: "caller" | "agent" | "transfer" | "error";
      transcript: TranscriptTurn[];
      durationSeconds: number;
      recordingUrl?: string;
    };

export interface TranscriptTurn {
  speaker: "caller" | "agent";
  text: string;
  atSeconds: number;
}

export interface VoiceToolReply {
  toolCallId: string;
  /** Read aloud or used by the voice model: short, no lists, no URLs. */
  speech: string;
  /** Asks the platform to pass the call to a person. */
  transferTo?: string;
}

export interface VoicePlatform {
  readonly name: string;
  verify(request: RawRequest): Promise<void>;
  parse(request: RawRequest): VoiceEvent[];
  /** Body in the shape that the platform expects. */
  formatToolReply(replies: readonly VoiceToolReply[]): unknown;
  /** Configuration to create the assistant in the platform, generated from the blueprint. */
  exportAssistant(input: { systemPrompt: string; greeting: string; tools: unknown[]; webhookUrl: string }): unknown;
}
