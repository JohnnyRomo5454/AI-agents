import { AppError, type CallRecord, type CallStore, type TenantId } from "@ai-agents/contracts";

export interface MemoryCallStoreOptions {
  /** The current version of each agent. */
  versionOf?: (agentId: string) => number;
}

/** For demos and tests, in one process. */
export class MemoryCallStore implements CallStore {
  readonly #calls = new Map<string, CallRecord>();
  readonly #versionOf: (agentId: string) => number;

  constructor({ versionOf = () => 1 }: MemoryCallStoreOptions = {}) {
    this.#versionOf = versionOf;
  }

  open: CallStore["open"] = async (tenantId, call) => {
    const key = this.#key(tenantId, call.callId);
    const known = this.#calls.get(key);
    if (known === undefined) {
      this.#calls.set(key, { ...structuredClone(call), conversationId: `call:${call.callId}`, agentVersion: this.#versionOf(call.agentId), requests: [] });
    } else {
      if (known.from === "") known.from = call.from;
      if (known.to === "") known.to = call.to;
      if (call.startedAt < known.startedAt) known.startedAt = call.startedAt;
    }
    return this.#copy(tenantId, call.callId);
  };

  get: CallStore["get"] = async (tenantId, callId) => structuredClone(this.#calls.get(this.#key(tenantId, callId)) ?? null);

  begin: CallStore["begin"] = async (tenantId, callId, request) => {
    const call = this.#find(tenantId, callId);
    const created = !call.requests.some(({ toolCallId }) => toolCallId === request.toolCallId);
    if (created) call.requests.push(structuredClone(request));
    return { created, call: structuredClone(call) };
  };

  finish: CallStore["finish"] = async (tenantId, callId, toolCallId, result) => {
    const request = this.#request(tenantId, callId, toolCallId);
    request.result ??= structuredClone(result);
    return this.#copy(tenantId, callId);
  };

  setLate: CallStore["setLate"] = async (tenantId, callId, toolCallId, isLate) => {
    const request = this.#request(tenantId, callId, toolCallId);
    if (isLate) request.isLate = true;
    else delete request.isLate;
  };

  end: CallStore["end"] = async (tenantId, callId, ending, language) => {
    const call = this.#find(tenantId, callId);
    if (call.ended === undefined) {
      call.ended = structuredClone(ending);
      call.language = language;
    }
    return structuredClone(call);
  };

  saveReport: CallStore["saveReport"] = async (tenantId, callId, report) => {
    this.#find(tenantId, callId).report = structuredClone(report);
  };

  setLead: CallStore["setLead"] = async (tenantId, callId, leadId) => {
    this.#find(tenantId, callId).leadId ??= leadId;
  };

  #key(tenantId: TenantId, callId: string): string {
    return `${tenantId} ${callId}`;
  }

  #find(tenantId: TenantId, callId: string): CallRecord {
    const call = this.#calls.get(this.#key(tenantId, callId));
    if (call === undefined) throw new AppError("not_found", "There is no such call");
    return call;
  }

  #copy(tenantId: TenantId, callId: string): CallRecord {
    return structuredClone(this.#find(tenantId, callId));
  }

  #request(tenantId: TenantId, callId: string, toolCallId: string): CallRecord["requests"][number] {
    const request = this.#find(tenantId, callId).requests.find((one) => one.toolCallId === toolCallId);
    if (request === undefined) throw new AppError("not_found", "There is no such request in the call");
    return request;
  }
}
