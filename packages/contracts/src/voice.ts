import type { ActionReport } from "./action.ts";
import type { RawRequest } from "./channel.ts";
import type { Language, TenantId, Timestamp } from "./common.ts";

/**
 * The voice platform (Retell, Vapi) handles audio, turns and telephony.
 * We own the business side: what the caller may do, the tools, the record and the handoff.
 * Inbound calls only. Outbound AI calls need prior consent and are out of scope.
 *
 * Any event can arrive twice, late or in another order.
 */
export type VoiceEvent =
  | {
      type: "call_started";
      callId: string;
      /** Empty when the number is hidden. It proves nothing: it can be forged. */
      from: string;
      to: string;
      at: Timestamp;
    }
  | {
      type: "tool_requested";
      callId: string;
      /** The same one when the platform tries again. */
      toolCallId: string;
      tool: string;
      input: unknown;
      /** What was said until now. Without it nobody can check a yes, so nothing that needs one is done. */
      transcript?: TranscriptTurn[];
    }
  | {
      type: "call_ended";
      callId: string;
      at: Timestamp;
      endedBy: "caller" | "agent" | "transfer" | "error";
      transcript: TranscriptTurn[];
      durationSeconds: number;
      recordingUrl?: string;
      /** What the platform charges for the call, when it says it. */
      costUsd?: number;
    };

export interface TranscriptTurn {
  speaker: "caller" | "agent";
  /** Of the agent, only what was heard: what an interruption cut is not here. */
  text: string;
  atSeconds: number;
}

export interface VoiceToolReply {
  toolCallId: string;
  /** The name of the tool that was asked for. Some platforms want it back with the answer. */
  tool?: string;
  /** Read aloud or used by the voice model: short, no lists, no URLs. */
  speech: string;
  /** For the voice model, never to be read aloud: the exact values that its next request needs. */
  data?: unknown;
  /** Asks the platform to pass the call to a person. */
  transferTo?: string;
  /** Asks the platform to hang up after `speech`. */
  endCall?: true;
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

// ---------------------------------------------------------------- the record of a call

export type CallEnding = Omit<Extract<VoiceEvent, { type: "call_ended" }>, "type" | "callId">;

/** One request of the voice model. */
export interface CallRequest {
  toolCallId: string;
  tool: string;
  input: unknown;
  at: Timestamp;
  /** How many turns the transcript had. */
  turn: number;
  /** Absent: it is still running, or the process died. */
  result?: { report: ActionReport; at: Timestamp };
  /** It took too long and the caller was asked to wait: whoever asks for it again receives this same one. */
  isLate?: boolean;
}

export type CallResult = "booked" | "moved" | "cancelled" | "message" | "answered" | "handed_off" | "emergency" | "wrong_number" | "no_answer" | "nothing";

/** Written by code from the actions that ran, never from what the model says that happened. */
export interface CallReport {
  result: CallResult;
  /** What the caller wanted, in their words or with the name of what they asked for. */
  reason: string;
  summary: string;
  /** What was really done. */
  done: string[];
  /** What somebody of the team has to do. */
  nextSteps: string[];
  /** Things that the agent said and nothing supports. */
  warnings: string[];
}

export interface CallRecord {
  callId: string;
  conversationId: string;
  agentId: string;
  agentVersion: number;
  from: string;
  to: string;
  language: Language;
  startedAt: Timestamp;
  requests: CallRequest[];
  ended?: CallEnding;
  report?: CallReport;
  /** The one of the CRM that has this call. */
  leadId?: string;
}

/** The memory of the calls. Every method can be repeated. */
export interface CallStore {
  /** Creates the call and its conversation, once. Later it only adds the numbers that were missing. */
  open(tenantId: TenantId, call: Pick<CallRecord, "callId" | "agentId" | "from" | "to" | "language" | "startedAt">): Promise<CallRecord>;
  get(tenantId: TenantId, callId: string): Promise<CallRecord | null>;
  /** Atomic. `created: false` when that request had arrived. `call` is how it is now, with the request inside. */
  begin(tenantId: TenantId, callId: string, request: Omit<CallRequest, "result" | "isLate">): Promise<{ created: boolean; call: CallRecord }>;
  /** Only the first result counts. */
  finish(tenantId: TenantId, callId: string, toolCallId: string, result: NonNullable<CallRequest["result"]>): Promise<CallRecord>;
  setLate(tenantId: TenantId, callId: string, toolCallId: string, isLate: boolean): Promise<void>;
  /** Only the first ending counts. The transcript becomes the messages of the conversation, and it is closed. */
  end(tenantId: TenantId, callId: string, ending: CallEnding, language: Language): Promise<CallRecord>;
  /** Replaces the earlier one: an action can end after the call. */
  saveReport(tenantId: TenantId, callId: string, report: CallReport): Promise<void>;
  setLead(tenantId: TenantId, callId: string, leadId: string): Promise<void>;
}
