/** A voice platform that exists only here. It signs like a real one, and its shapes are of nobody: the real ones have their adapters. */
import { AppError, type RawRequest, type VoiceEvent, type VoicePlatform, type VoiceToolReply } from "@ai-agents/contracts";
import { signHmac, verifyHmac } from "@ai-agents/core";
import { z } from "zod";

const turn = z.object({ speaker: z.enum(["caller", "agent"]), text: z.string(), atSeconds: z.number() });
const at = z.iso.datetime();
const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("call_started"), callId: z.string().min(1), from: z.string(), to: z.string(), at }),
  z.object({ type: z.literal("tool_requested"), callId: z.string().min(1), toolCallId: z.string().min(1), tool: z.string(), input: z.unknown(), transcript: z.array(turn).optional() }),
  z.object({
    type: z.literal("call_ended"),
    callId: z.string().min(1),
    at,
    endedBy: z.enum(["caller", "agent", "transfer", "error"]),
    transcript: z.array(turn),
    durationSeconds: z.number(),
    recordingUrl: z.string().optional(),
    costUsd: z.number().optional(),
  }),
]);
const bodySchema = z.object({ events: z.array(eventSchema) });

const SECRET = "fake-voice-secret";
const HEADER = "x-fake-voice-signature";

export class FakeVoicePlatform implements VoicePlatform {
  readonly name = "fake";

  async verify({ headers, body }: RawRequest): Promise<void> {
    if (!verifyHmac({ payload: body, signature: headers[HEADER] ?? "", secret: SECRET })) throw new AppError("unauthorized", "The signature of the voice platform is not valid");
  }

  parse({ body }: RawRequest): VoiceEvent[] {
    let read: unknown;
    try {
      read = JSON.parse(Buffer.from(body).toString("utf8"));
    } catch {
      throw new AppError("invalid_input", "The body is not JSON");
    }
    const parsed = bodySchema.safeParse(read);
    if (!parsed.success) throw new AppError("invalid_input", `The event of the voice platform is not valid: ${z.prettifyError(parsed.error)}`);
    // What is absent stays absent.
    return parsed.data.events as VoiceEvent[];
  }

  formatToolReply(replies: readonly VoiceToolReply[]): { results: VoiceToolReply[] } {
    return { results: [...replies] };
  }

  exportAssistant(input: Parameters<VoicePlatform["exportAssistant"]>[0]): unknown {
    return { platform: this.name, ...input };
  }

  /** What the platform would send. */
  signed(...events: VoiceEvent[]): RawRequest {
    const body = Buffer.from(JSON.stringify({ events }));
    return { headers: { [HEADER]: signHmac(body, SECRET) }, body, query: {} };
  }
}
