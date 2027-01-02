/**
 * Retell, without Retell: what it delivers, signed, and the part of its account that this repository uses. Built by
 * hand, nothing here was recorded from Retell.
 * - The signature is made as `lib/webhook_auth.js` of https://www.npmjs.com/package/retell-sdk/v/6.2.32 checks it.
 * - The `call` object and the account follow the types of that package.
 * - The bodies around a call: https://docs.retellai.com/build/single-multi-prompt/custom-function,
 *   https://docs.retellai.com/features/webhook and https://docs.retellai.com/features/inbound-call-webhook
 */
import { createHmac } from "node:crypto";
import type { RawRequest, TranscriptTurn, VoiceEvent } from "@ai-agents/contracts";

type Body = Record<string, unknown>;

interface Version extends Body {
  version: number;
  is_published: boolean;
}

export const retellTranscript = (turns: readonly TranscriptTurn[]) =>
  turns.map(({ speaker, text, atSeconds }) => ({ role: speaker === "agent" ? "agent" : "user", content: text, words: [{ word: text.split(" ")[0], start: atSeconds, end: atSeconds + 0.4 }] }));

const REASONS = { caller: "user_hangup", agent: "agent_hangup", transfer: "call_transfer", error: "error_unknown" };

export function retellBody(event: VoiceEvent): unknown {
  if (event.type === "tool_requested") {
    const args = event.input as Body;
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
    const call = { call_id: event.callId, start_timestamp: Date.parse(event.at) };
    // From the browser of whoever tries the assistant, without numbers: https://docs.retellai.com/api-references/create-web-call
    if (event.to === "") return { event: "call_started", call: { ...call, call_type: "web_call", access_token: "for-the-browser" } };
    return { event: "call_started", call: { ...call, call_type: "phone_call", ...(event.from === "" ? {} : { from_number: event.from }), to_number: event.to, direction: "inbound" } };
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

export function retellSigned(body: unknown, at: number, key: string): RawRequest {
  const bytes = Buffer.from(JSON.stringify(body));
  const digest = createHmac("sha256", key).update(bytes).update(String(at)).digest("hex");
  return { headers: { "x-retell-signature": `v=${at},d=${digest}`, "content-type": "application/json" }, body: bytes, query: {} };
}

const reply = (status: number, body?: unknown): Response => new Response(body === undefined ? null : JSON.stringify(body), { status });

export class FakeRetell {
  readonly apiKey: string;
  /** Every request to its account, in order. */
  readonly requests: { method: string; path: string; body: Body }[] = [];
  readonly voices = [
    { voice_id: "fake-Lucia", voice_name: "Lucia", provider: "elevenlabs", gender: "female", accent: "Mexican", preview_audio_url: "https://voices.retell.test/lucia.mp3" },
    { voice_id: "fake-Daniel", voice_name: "Daniel", provider: "cartesia", gender: "male", accent: "American" },
  ];
  /** The numbers of the account, with what each one does. */
  readonly numbers = new Map<string, Body>();
  readonly #llms = new Map<string, Version[]>();
  readonly #agents = new Map<string, Version[]>();
  /** The calls without a number, with what was written in them and who joined. */
  readonly webCalls: { callId: string; agentId: string; metadata: Body; offer?: string }[] = [];
  readonly #faults: number[] = [];

  constructor({ apiKey = "key_fake_retell", numbers = [] }: { apiKey?: string; numbers?: readonly string[] } = {}) {
    this.apiKey = apiKey;
    for (const number of numbers) this.numbers.set(number, { phone_number: number, inbound_fallback_enabled: false });
  }

  // ---------------------------------------------------------------- what it delivers

  webhook(event: VoiceEvent, at: Date): RawRequest {
    return this.signed(retellBody(event), at);
  }
  /** What a number asks before the call is answered. */
  incoming(from: string, to: string, at: Date): RawRequest {
    return this.signed({ event: "call_inbound", call_inbound: { ...(from === "" ? {} : { from_number: from }), to_number: to } }, at);
  }
  signed(body: unknown, at: Date): RawRequest {
    return retellSigned(body, at.getTime(), this.apiKey);
  }

  // ---------------------------------------------------------------- its account

  /** The next requests get these answers. 0 lets one through. */
  failNext(...statuses: number[]): void {
    this.#faults.push(...statuses);
  }

  /** One that was made before. */
  addAgent(agentId: string): void {
    this.#agents.set(agentId, [{ agent_id: agentId, response_engine: { type: "retell-llm", llm_id: "llm_before" }, version: 0, is_published: true }]);
  }

  /** The last version of an agent, and of its model. */
  agent(agentId: string): { agent: Version; llm: Version } | undefined {
    const agent = this.#agents.get(agentId)?.at(-1);
    const engine = agent?.response_engine as { llm_id: string } | undefined;
    const llm = this.#llms.get(engine?.llm_id ?? "")?.at(-1);
    return agent === undefined || llm === undefined ? undefined : { agent, llm };
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? "GET";
    const body = init?.body === undefined || init.body === null ? {} : (JSON.parse(init.body as string) as Body);
    const fault = this.#faults.shift();
    this.requests.push({ method, path: `${url.pathname}${url.search}`, body });
    if (fault !== undefined && fault !== 0) return reply(fault, { status: fault, message: "fault" });
    const joined = /^\/webrtc-proxy\/([^/]+)\/v1\/webrtc\/sessions$/.exec(url.pathname)?.[1];
    if (joined !== undefined) {
      const call = this.webCalls.find(({ callId }) => callId === joined);
      // The token of the call, and never the key of the account.
      if (call === undefined || new Headers(init?.headers).get("authorization") !== `Bearer token_of_${joined}` || body.identity !== "client") return reply(403, { message: "Forbidden" });
      call.offer = body.sdp as string;
      return reply(201, { session_id: `session_of_${joined}`, sdp: `v=0\r\nanswer to ${String(body.sdp)}` });
    }
    if (url.origin !== "https://api.retellai.com" || new Headers(init?.headers).get("authorization") !== `Bearer ${this.apiKey}`) return reply(401, { status: 401, message: "Invalid API key" });
    const [, action = "", id = ""] = /^\/([a-z-]+)(?:\/([^/]+))?$/.exec(url.pathname.replace(/^\/v3(?=\/)/, "")) ?? [];
    return this.#answer(`${method} /${action}`, decodeURIComponent(id), Number(url.searchParams.get("version") ?? -1), body);
  };

  #answer(route: string, id: string, version: number, body: Body): Response {
    const missing = reply(404, { status: 404, message: "Not found" });
    const refused = (message: string): Response => reply(400, { status: 400, message });
    const change = (versions: Version[] | undefined): Response => {
      const one = versions?.find((each) => each.version === version);
      if (one === undefined) return missing;
      // What answers calls is never changed under them.
      if (one.is_published) return refused("Cannot update a published version");
      return reply(200, Object.assign(one, body));
    };
    switch (route) {
      case "GET /list-voices":
        return reply(200, this.voices);
      case "POST /create-retell-llm": {
        const made: Version = { ...body, llm_id: `llm_${this.#llms.size + 1}`, version: 0, is_published: false };
        this.#llms.set(made.llm_id as string, [made]);
        return reply(201, made);
      }
      case "PATCH /update-retell-llm":
        return change(this.#llms.get(id));
      case "POST /create-agent": {
        const engine = body.response_engine as { type: string; llm_id: string };
        if (!this.#llms.has(engine.llm_id)) return refused("The LLM does not exist");
        if (!this.voices.some((voice) => voice.voice_id === body.voice_id)) return refused("The voice does not exist");
        const made: Version = { ...body, response_engine: { ...engine, version: 0 }, agent_id: `agent_${this.#agents.size + 1}`, version: 0, is_published: false };
        this.#agents.set(made.agent_id as string, [made]);
        return reply(201, made);
      }
      case "POST /create-web-call": {
        if (!this.#agents.has(body.agent_id as string)) return missing;
        const callId = `call_web_${this.webCalls.length + 1}`;
        this.webCalls.push({ callId, agentId: body.agent_id as string, metadata: (body.metadata ?? {}) as Body });
        return reply(201, { call_id: callId, access_token: `token_of_${callId}`, call_type: "web_call" });
      }
      case "GET /get-agent": {
        const last = this.#agents.get(id)?.at(-1);
        return last === undefined ? missing : reply(200, last);
      }
      case "PATCH /update-agent":
        return change(this.#agents.get(id));
      case "POST /create-agent-version": {
        const versions = this.#agents.get(id);
        const base = versions?.find((one) => one.version === body.base_version);
        if (versions === undefined || base === undefined) return missing;
        const next = (versions.at(-1)?.version ?? 0) + 1;
        const engine = base.response_engine as { type: string; llm_id: string };
        const llms = this.#llms.get(engine.llm_id) ?? [];
        llms.push({ ...(llms.at(-1) as Version), version: next, is_published: false });
        const made: Version = { ...base, response_engine: { ...engine, version: next }, version: next, is_published: false };
        versions.push(made);
        return reply(201, made);
      }
      case "POST /publish-agent-version": {
        const one = this.#agents.get(id)?.find((each) => each.version === body.version);
        if (one === undefined) return missing;
        one.is_published = true;
        const engine = one.response_engine as { llm_id: string; version: number };
        for (const llm of this.#llms.get(engine.llm_id) ?? []) if (llm.version === engine.version) llm.is_published = true;
        return reply(200);
      }
      case "GET /get-phone-number": {
        const number = this.numbers.get(id);
        return number === undefined ? missing : reply(200, number);
      }
      case "PATCH /update-phone-number": {
        const number = this.numbers.get(id);
        return number === undefined ? missing : reply(200, Object.assign(number, body));
      }
      default:
        return missing;
    }
  }
}
