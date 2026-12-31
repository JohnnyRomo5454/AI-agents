/** Both versions generated from a phone folder (with or without visits) have these two tools. */
const isPhoneChat = ({ name, tools }: AgentBlueprint): boolean =>
  name.endsWith(" chat assistant") && tools.includes("take_message") && tools.includes("report_emergency");

/** The phones that this server answers: one for each folder of `BUSINESSES_DIR`. */
import { isDeepStrictEqual } from "node:util";
import type { AgentBlueprint, TenantId } from "@ai-agents/contracts";
import { withLock } from "@ai-agents/connectors";
import { sleep, type Alerts } from "@ai-agents/core";
import { CHAT_AGENT_ID } from "@ai-agents/receptionist";
import type { PostgresJobWorker } from "@ai-agents/storage";
import type { InboundSms } from "@ai-agents/channels";
import { handlePhoneJobs, planAfterCall, planRegular, receiveText, watchLimit, type PhoneRuntime } from "./after-call.ts";
import type { BusinessFolder } from "./folder.ts";
import { blueprintOf, chatBlueprintOf, openLine, type LineDeps, type PhoneLine } from "./line.ts";

export interface PhonesDeps extends LineDeps {
  alerts: Alerts;
  serverSecret: string;
}

/** For a business that this server did not know. Its calls are kept as long as anything else of a customer. */
const NEW_BUSINESS = { dailyBudgetUsd: 5, retentionDays: 90 } as const;

export class Phones {
  readonly #businesses: readonly BusinessFolder[];
  readonly #deps: PhonesDeps;
  readonly #lines = new Map<string, PhoneLine>();
  readonly #runtime: PhoneRuntime;

  constructor(businesses: readonly BusinessFolder[], deps: PhonesDeps) {
    this.#businesses = businesses;
    this.#deps = deps;
    const { storage, clock, logger, alerts, serverSecret, countAttempt } = deps;
    this.#runtime = { storage, clock, logger, alerts, serverSecret, countAttempt, lineOf: (id) => this.#lines.get(id) };
  }

  /** Before the first call and the first job: every business and its assistant as its file says, and what has to be waiting. */
  async prepare(): Promise<void> {
    for (const business of this.#businesses) {
      const blueprint = await this.#save(business, blueprintOf(business.file));
      const chat = await this.#save(business, chatBlueprintOf(business.file));
      const { chatModel: _, ...voiceOnly } = this.#deps;
      const line = openLine(business, blueprint, isPhoneChat(chat) ? this.#deps : voiceOnly, { callStarted: (one) => watchLimit(this.#runtime, one), afterCall: (one, call, facts) => planAfterCall(this.#runtime, one, call, facts) });
      this.#lines.set(business.id, line);
      await planRegular(this.#runtime, line);
      this.#deps.logger.info(`The phone of ${business.file.name} is ready`, { tenantId: line.tenantId, agentVersion: blueprint.version });
    }
  }

  lineOf(id: string): PhoneLine | undefined {
    return this.#lines.get(id);
  }

  get lines(): readonly PhoneLine[] {
    return [...this.#lines.values()];
  }

  /** Whether a call is answered. Whoever calls again and again only spends the minutes of the business. */
  async accepts({ tenantId, file: { line } }: PhoneLine, from: string): Promise<boolean> {
    // From its own number: the assistant passed a call to a phone that sends its calls back here.
    if (from !== "" && (line.blocked.includes(from) || from === line.number)) return false;
    const isHidden = !from.startsWith("+");
    const calls = await this.#deps.countAttempt(tenantId, `phone-call:${isHidden ? "hidden" : from}`, 60 * 60_000);
    // Behind a hidden number there can be many people.
    return calls <= line.maxCallsPerHour * (isHidden ? 3 : 1);
  }

  receiveText(line: PhoneLine, sms: InboundSms): Promise<string | undefined> {
    return receiveText(this.#runtime, line, sms);
  }

  handleJobs(worker: PostgresJobWorker): void {
    handlePhoneJobs(worker, this.#runtime);
  }

  /** What is running in a call ends, so that the database can be closed. */
  async idle(): Promise<void> {
    await Promise.all(this.lines.map(({ gateway }) => gateway.idle()));
  }

  /** Another version only when the file changed: each call says which one answered it. */
  async #save({ id, file }: BusinessFolder, wanted: ReturnType<typeof blueprintOf>): Promise<AgentBlueprint> {
    const { storage, clock, token } = this.#deps;
    const tenantId = id as TenantId;
    if ((await storage.getTenant(tenantId)) === null) await storage.saveTenant(tenantId, { name: file.name, ...NEW_BUSINESS });
    const save = (): Promise<AgentBlueprint> =>
      storage.forTenant(tenantId, async ({ agents }) => {
        const saved = await agents.get(wanted.id);
        if (saved !== null) {
          if (wanted.id === CHAT_AGENT_ID && !isPhoneChat(saved)) {
            this.#deps.logger.warn("The existing chat agent is kept. The phone folder will answer calls only.", { tenantId });
            return saved;
          }
          const { tenantId: _, version: __, ...before } = saved;
          if (isDeepStrictEqual(before, wanted)) return saved;
        }
        return agents.save(wanted);
      });
    // The server and its workers start at the same time, and each of them comes here.
    return withLock(storage.coordinator, tenantId, `phone:blueprint:${wanted.id}`, save, { holder: token(), clock, sleep: (ms) => sleep(ms) });
  }
}
