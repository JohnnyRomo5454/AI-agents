import { AppError, type ActionReport, type CallEnding, type CallRecord, type CallReport, type CallStore, type Language } from "@ai-agents/contracts";
import { conversationsOf, messagesOf } from "./conversations.ts";
import type { InTransaction } from "./run-memory.ts";
import { iso, json, type Tenant } from "./tenant.ts";

interface CallRow {
  id: string;
  conversation_id: string;
  agent_id: string;
  agent_version: number;
  from_number: string;
  to_number: string;
  language: Language;
  started_at: Date;
  ending: CallEnding | null;
  report: CallReport | null;
  lead_id: string | null;
}
interface RequestRow {
  id: string;
  tool: string;
  input: unknown;
  at: Date;
  turn: number;
  report: ActionReport | null;
  finished_at: Date | null;
  is_late: boolean;
}

const missing = (): AppError => new AppError("not_found", "There is no such call");

async function read(tenant: Tenant, callId: string): Promise<CallRecord | null> {
  const { rows } = await tenant.query<CallRow>(
    `select c.id, c.conversation_id, v.agent_id, v.agent_version, c.from_number, c.to_number, v.language, c.started_at, c.ending, c.report, c.lead_id
     from calls c join conversations v on v.tenant_id = c.tenant_id and v.id = c.conversation_id
     where c.tenant_id = $1 and c.id = $2`,
    callId,
  );
  const row = rows[0];
  if (row === undefined) return null;
  const { rows: requests } = await tenant.query<RequestRow>(
    "select id, tool, input, at, turn, report, finished_at, is_late from call_requests where tenant_id = $1 and call_id = $2 order by seq",
    callId,
  );
  return {
    callId: row.id,
    conversationId: row.conversation_id,
    agentId: row.agent_id,
    agentVersion: row.agent_version,
    from: row.from_number,
    to: row.to_number,
    language: row.language,
    startedAt: iso(row.started_at),
    requests: requests.map(({ id, tool, input, at, turn, report, finished_at, is_late }) => ({
      toolCallId: id,
      tool,
      input,
      at: iso(at),
      turn,
      ...(report === null || finished_at === null ? {} : { result: { report, at: iso(finished_at) } }),
      ...(is_late ? { isLate: true } : {}),
    })),
    ...(row.ending === null ? {} : { ended: row.ending }),
    ...(row.report === null ? {} : { report: row.report }),
    ...(row.lead_id === null ? {} : { leadId: row.lead_id }),
  };
}

const known = async (tenant: Tenant, callId: string): Promise<CallRecord> => {
  const call = await read(tenant, callId);
  if (call === null) throw missing();
  return call;
};

/** Whoever changes a call waits for the previous one, so each of them sees what the other did. */
async function lock(tenant: Tenant, callId: string): Promise<boolean> {
  const { count } = await tenant.query("select 1 from calls where tenant_id = $1 and id = $2 for update", callId);
  return count > 0;
}
async function mustLock(tenant: Tenant, callId: string): Promise<void> {
  if (!(await lock(tenant, callId))) throw missing();
}

async function changeRequest(tenant: Tenant, callId: string, toolCallId: string, set: string, ...params: unknown[]): Promise<void> {
  const { count } = await tenant.query(`update call_requests set ${set} where tenant_id = $1 and call_id = $2 and id = $3`, callId, toolCallId, ...params);
  if (count === 0) throw new AppError("not_found", "There is no such request in the call");
}

export function callsIn(run: InTransaction): CallStore {
  return {
    open: (tenantId, { callId, agentId, from, to, language, startedAt }) =>
      run(tenantId, async (tenant) => {
        // Two events of a new call can arrive together, and there is no row yet to lock.
        await tenant.query("select pg_advisory_xact_lock(hashtextextended($1 || ' call ' || $2, 0))", callId);
        if (await lock(tenant, callId)) {
          await tenant.query(
            `update calls set
               from_number = case when from_number = '' then $3 else from_number end,
               to_number = case when to_number = '' then $4 else to_number end,
               started_at = least(started_at, $5::timestamptz)
             where tenant_id = $1 and id = $2`,
            callId,
            from,
            to,
            startedAt,
          );
        } else {
          const { rows } = await tenant.query<{ version: number }>("select latest_version as version from agents where tenant_id = $1 and id = $2", agentId);
          if (rows[0] === undefined) throw new AppError("not_found", "There is no such agent");
          // Two people can call from the same number at the same time, so each call is a conversation of its own.
          const conversation = await conversationsOf(tenant).create({ channel: "voice", agentId, agentVersion: rows[0].version, customer: { channelUserId: callId }, language, status: "ai" });
          await tenant.query(
            "insert into calls (tenant_id, id, conversation_id, from_number, to_number, started_at) values ($1, $2, $3, $4, $5, $6::timestamptz)",
            callId,
            conversation.id,
            from,
            to,
            startedAt,
          );
        }
        const call = await known(tenant, callId);
        if (call.from !== "") {
          await tenant.query("update conversations set customer = customer || $3::jsonb where tenant_id = $1 and id = $2", call.conversationId, json({ phone: call.from }));
        }
        return call;
      }),

    get: (tenantId, callId) => run(tenantId, (tenant) => read(tenant, callId)),

    begin: (tenantId, callId, { toolCallId, tool, input, at, turn }) =>
      run(tenantId, async (tenant) => {
        await mustLock(tenant, callId);
        const { count } = await tenant.query(
          `insert into call_requests (tenant_id, call_id, id, conversation_id, tool, input, at, turn)
           select $1, $2, $3, conversation_id, $4, $5::jsonb, $6::timestamptz, $7::int from calls where tenant_id = $1 and id = $2
           on conflict (tenant_id, call_id, id) do nothing`,
          callId,
          toolCallId,
          tool,
          json(input),
          at,
          turn,
        );
        return { created: count > 0, call: await known(tenant, callId) };
      }),

    finish: (tenantId, callId, toolCallId, { report, at }) =>
      run(tenantId, async (tenant) => {
        await mustLock(tenant, callId);
        await changeRequest(tenant, callId, toolCallId, "report = coalesce(report, $4::jsonb), finished_at = coalesce(finished_at, $5::timestamptz)", json(report), at);
        return known(tenant, callId);
      }),

    setLate: (tenantId, callId, toolCallId, isLate) => run(tenantId, (tenant) => changeRequest(tenant, callId, toolCallId, "is_late = $4::boolean", isLate)),

    end: (tenantId, callId, ending, language) =>
      run(tenantId, async (tenant) => {
        await mustLock(tenant, callId);
        const { count } = await tenant.query("update calls set ending = $3::jsonb where tenant_id = $1 and id = $2 and ending is null", callId, json(ending));
        const call = await known(tenant, callId);
        if (count === 0) return call;
        const { conversationId } = call;
        for (const [index, { speaker, text }] of ending.transcript.entries()) {
          await messagesOf(tenant).add({ conversationId, author: speaker === "caller" ? "customer" : "agent", text, citations: [], externalId: `${callId}:${index}` });
        }
        // What waits for a yes stays: the last request of a call can arrive after its end, with the yes that was said.
        await tenant.query("update conversations set status = 'closed', language = $3 where tenant_id = $1 and id = $2", conversationId, language);
        return known(tenant, callId);
      }),

    saveReport: (tenantId, callId, report) =>
      run(tenantId, async (tenant) => {
        const { count } = await tenant.query("update calls set report = $3::jsonb where tenant_id = $1 and id = $2", callId, json(report));
        if (count === 0) throw missing();
      }),

    setLead: (tenantId, callId, leadId) =>
      run(tenantId, async (tenant) => {
        const { count } = await tenant.query("update calls set lead_id = coalesce(lead_id, $3) where tenant_id = $1 and id = $2", callId, leadId);
        if (count === 0) throw missing();
      }),
  };
}
