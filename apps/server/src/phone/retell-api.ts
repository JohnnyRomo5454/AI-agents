/**
 * What is created and changed in the account of Retell. Addresses and bodies: the types of the official package
 * https://www.npmjs.com/package/retell-sdk/v/6.2.32, read on 2026-12-26. Nothing here was tried with a real account.
 */
import { AppError } from "@ai-agents/contracts";
import { exchange, type Fetch } from "@ai-agents/connectors";
import { cleanText, HttpError, toAppError } from "@ai-agents/core";
import { z } from "zod";

const API = "https://api.retellai.com";
/** Whoever calls is hearing it ring. */
const JOIN_MS = 8000;
const JOIN_TRIES = 3;

export interface RetellApiOptions {
  apiKey: string;
  fetch?: Fetch;
  timeoutMs?: number;
}

const agentSchema = z.object({
  agent_id: z.string().min(1),
  version: z.number(),
  is_published: z.boolean().optional(),
  response_engine: z.object({ type: z.string(), llm_id: z.string().optional(), version: z.number().nullish() }),
});
export type RetellAgent = z.infer<typeof agentSchema>;

const voiceSchema = z.object({ voice_id: z.string(), voice_name: z.string(), provider: z.string(), gender: z.string().optional(), accent: z.string().optional(), age: z.string().optional(), preview_audio_url: z.string().optional() });
export type RetellVoiceInfo = z.infer<typeof voiceSchema>;

const numberSchema = z.object({
  phone_number: z.string(),
  nickname: z.string().nullish(),
  fallback_number: z.string().nullish(),
  inbound_fallback_enabled: z.boolean().optional(),
  inbound_agents: z.array(z.object({ agent_id: z.string() })).nullish(),
});
export type RetellNumber = z.infer<typeof numberSchema>;

const refusal = z.object({ message: z.string().optional(), error_message: z.string().optional() });
function reasonOf(body: unknown): string {
  const { message, error_message: other } = refusal.safeParse(body).data ?? {};
  const words = cleanText(message ?? other ?? (body === undefined ? "" : JSON.stringify(body)));
  return words === "" ? "" : `: ${words.slice(0, 400)}`;
}

export class RetellApi {
  readonly #options: RetellApiOptions;

  constructor(options: RetellApiOptions) {
    this.#options = options;
  }

  async voices(): Promise<RetellVoiceInfo[]> {
    return this.#send("GET", "/list-voices", undefined, z.array(voiceSchema));
  }

  createLlm(body: object): Promise<{ llm_id: string }> {
    return this.#send("POST", "/create-retell-llm", body, z.object({ llm_id: z.string().min(1) }));
  }
  /** Only a draft can be changed. */
  async updateLlm(llmId: string, version: number, body: object): Promise<void> {
    await this.#send("PATCH", `/update-retell-llm/${encodeURIComponent(llmId)}?version=${version}`, body, z.unknown());
  }

  createAgent(body: object): Promise<RetellAgent> {
    return this.#send("POST", "/create-agent", body, agentSchema);
  }
  agent(agentId: string): Promise<RetellAgent> {
    return this.#send("GET", `/get-agent/${encodeURIComponent(agentId)}`, undefined, agentSchema);
  }
  async updateAgent(agentId: string, version: number, body: object): Promise<void> {
    await this.#send("PATCH", `/update-agent/${encodeURIComponent(agentId)}?version=${version}`, body, z.unknown());
  }
  /** A draft of the agent and of its model, from a version that was published and cannot be changed. */
  async createVersion(agentId: string, baseVersion: number): Promise<void> {
    await this.#send("POST", `/create-agent-version/${encodeURIComponent(agentId)}`, { base_version: baseVersion }, z.unknown());
  }
  async publish(agentId: string, version: number): Promise<void> {
    await this.#send("POST", `/publish-agent-version/${encodeURIComponent(agentId)}`, { version }, z.unknown());
  }

  number(number: string): Promise<RetellNumber> {
    return this.#send("GET", `/get-phone-number/${encodeURIComponent(number)}`, undefined, numberSchema);
  }
  updateNumber(number: string, body: object): Promise<RetellNumber> {
    return this.#send("PATCH", `/update-phone-number/${encodeURIComponent(number)}`, body, numberSchema);
  }

  /** From now on its calls go straight to another phone, or, with null, to the assistant again. */
  async passCallsTo(number: string, to: string | null): Promise<void> {
    await this.updateNumber(number, to === null ? { inbound_fallback_enabled: false } : { fallback_number: to, inbound_fallback_enabled: true });
  }

  /** A call without a number. Whoever has the token can join it, for 30 seconds. */
  async webCall(agentId: string, metadata: object): Promise<{ callId: string; token: string }> {
    const { call_id: callId, access_token: token } = await this.#send("POST", "/v3/create-web-call", { agent_id: agentId, metadata }, z.object({ call_id: z.string().min(1), access_token: z.string().min(1) }));
    return { callId, token };
  }

  /**
   * Connects somebody to that call: their offer of WebRTC for the answer of Retell. As the official page does it, in
   * `src/gateway-transport.ts` of https://www.npmjs.com/package/retell-client-js-sdk/v/3.0.6
   */
  async join({ callId, token }: { callId: string; token: string }, sdp: string): Promise<string> {
    const { fetch } = this.#options;
    for (let attempt = 1; ; attempt++) {
      const given = await exchange(
        { method: "POST", url: `${API}/webrtc-proxy/${encodeURIComponent(callId)}/v1/webrtc/sessions`, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ identity: "client", sdp }) },
        { ...(fetch === undefined ? {} : { fetch }), timeoutMs: JOIN_MS },
      );
      const answer = z.object({ sdp: z.string().startsWith("v=0") }).safeParse(given.body);
      if (given.ok && answer.success) return answer.data.sdp;
      // The room is still being opened. The same person again takes the place of their first try.
      if ((given.status === 502 || given.status === 503) && attempt < JOIN_TRIES) continue;
      throw new AppError("unavailable", `Retell did not connect the call (${given.status})`);
    }
  }

  async #send<T>(method: "GET" | "POST" | "PATCH", path: string, body: object | undefined, answer: z.ZodType<T>): Promise<T> {
    const { apiKey, fetch, timeoutMs } = this.#options;
    const headers = { authorization: `Bearer ${apiKey}`, ...(body === undefined ? {} : { "content-type": "application/json" }) };
    const given = await exchange({ method, url: `${API}${path}`, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, { ...(fetch === undefined ? {} : { fetch }), ...(timeoutMs === undefined ? {} : { timeoutMs }) });
    const asked = path.split(/[/?]/)[1] ?? "";
    // Its own words: they are about what was asked to create, and whoever creates it has to read them.
    if (!given.ok) throw toAppError(new HttpError(given.status, `Retell answered ${given.status} to ${asked}${reasonOf(given.body)}`));
    const read = answer.safeParse(given.body);
    if (!read.success) throw new AppError("unavailable", `Retell answered something else to ${asked}: ${read.error.issues.map(({ path: at }) => at.join(".") || "all of it").join(", ")}`);
    return read.data;
  }
}
