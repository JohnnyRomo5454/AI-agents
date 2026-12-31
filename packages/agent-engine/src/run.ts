import { createHash } from "node:crypto";
import {
  AppError,
  type ActionInput,
  type ActionOutcome,
  type ActionRecord,
  type ActionReport,
  type AgentEvent,
  type AnswerEvidence,
  type AnswerProblem,
  type CheckedMessage,
  type ConversationRef,
  type ErrorCode,
  type HandoffReason,
  type Language,
  type ModelMessage,
  type ModelRequest,
  type PendingApproval,
  type StopReason,
  type Tool,
  type ToolCall,
  type ToolOutcome,
} from "@ai-agents/contracts";
import { abortError, requestedWait, sleep, toAppError, withTimeout, type Logger } from "@ai-agents/core";
import { z } from "zod";
import { CitationBook } from "./citations.ts";
import { append, fitHistory, repairHistory, textOf } from "./context.ts";
import { asksForPerson, readReply, sensitiveTopic } from "./customer-words.ts";
import { unansweredInARow } from "./knowledge-signal.ts";
import { Passages } from "./passages.ts";
import { CONFIRM_ACTION, REQUEST_HUMAN, type RegisteredTool } from "./registry.ts";
import { Spending } from "./spending.ts";
import { buildSystemPrompt } from "./system-prompt.ts";
import { TEXTS, approvalQuestion, correctionNote, doneNotice, handoffSummary } from "./texts.ts";
import { Tracer } from "./tracer.ts";
import type { AgentRun, DecisionInput, EngineDeps, MessageInput } from "./types.ts";

const DEFAULT_TOOL_TIMEOUT_MS = 10_000;
const SUMMARY_TIMEOUT_MS = 10_000;
const MAX_PROVIDER_WAIT_MS = 15_000;
/** The first time is a request, the second a doubt, the third a loop. */
const MAX_SAME_CALL = 3;
/** One mistake and one chance to correct it. */
const MAX_BAD_CALLS = 2;

/** With these answers the other system says no. After any other failure, nobody knows whether it did the work. */
const NOT_DONE_CODES: ReadonlySet<ErrorCode> = new Set([
  "invalid_input",
  "not_found",
  "unauthorized",
  "forbidden",
  "conflict",
  "rate_limited",
  "budget_exceeded",
  "not_supported",
]);

/** What the model reads when a tool fails. The real message can carry internal details, so it only goes to the log. */
const FAILURES: Partial<Record<ErrorCode, string>> = {
  invalid_input: "The system rejected these details.",
  not_found: "It was not found.",
  conflict: "It is no longer available: something changed or somebody else took it.",
  not_supported: "The system cannot do that.",
};
const FAILED = "The tool failed. Do not guess its result.";
const UNKNOWN = "Nobody knows whether this was done. Do not repeat it and do not say that it is done.";
const NOT_RUN = "Not run: the conversation stopped before. Nothing was done.";

/** What the history keeps of a message that nobody could read. */
const UNREADABLE = { empty: "[The message of the customer arrived empty]", too_long: "[The customer sent a text that is too long to be read]" };
/** Enough to find "a person, please" in a text that is too long for everything else. */
const FIRST_CHARS = 2000;

/** What the customer hears when the model insists on something that cannot be said. */
const SAFE_ANSWER = {
  unsupported_figure: "unsure",
  wrong_subject: "unsure",
  wrong_citation: "unsure",
  not_done: "unsure",
  promise: "refused",
  internal_data: "refused",
  pretends_human: "assistant",
  language: "refused",
} as const satisfies Record<AnswerProblem["code"], keyof typeof TEXTS>;

const requestHumanInput = z.object({
  reason: z.enum(["customer_asked", "not_in_knowledge", "sensitive_topic", "upset_customer"]).catch("customer_asked"),
  summary: z.string().catch(""),
});

export const requestHumanDefinition = {
  name: REQUEST_HUMAN,
  description: "Passes the conversation to a person of the business. Use it when the rules say so.",
  inputSchema: {
    type: "object",
    properties: {
      reason: { type: "string", enum: ["customer_asked", "not_in_knowledge", "sensitive_topic", "upset_customer"] },
      summary: { type: "string", description: "What the customer wants, in one sentence, for the person who takes over." },
    },
    required: ["reason", "summary"],
    additionalProperties: false,
  },
};

export const confirmDefinition = {
  name: CONFIRM_ACTION,
  description:
    "Does what is waiting for the yes of the customer. Use it only after reading them the whole question and hearing their yes. If they said no, or changed something, do not use it: ask again for the right action.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
};

/** Why and how the run ends. */
interface Ending {
  stop: StopReason;
  /** Said by the engine after whatever the model said. */
  text?: string;
  handoff?: { reason: HandoffReason; wants?: string; missing?: string[] };
  approval?: PendingApproval;
}

/** One step of the model. */
interface Answer {
  /** What the customer read. */
  text: string;
  calls: ToolCall[];
  reason: string;
  /** Why the rest did not reach the customer. */
  problem?: AnswerProblem;
  withheld: string;
}

interface ReadyCall {
  call: ToolCall;
  tool: Tool;
  input: unknown;
  /** Same tool and same input, same value. */
  fingerprint: string;
}

interface Performed {
  outcome: ActionOutcome;
  /** It reached another system and nobody knows how it ended. */
  unknown: boolean;
}

/** The same object written in another order is the same request. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, canonical(item)]),
  );
}

const fingerprintOf = (tool: string, input: unknown): string =>
  `${tool}:${createHash("sha256")
    .update(JSON.stringify(canonical(input)) ?? "")
    .digest("hex")
    .slice(0, 32)}`;

/** A tool can run successfully and report that the requested change was refused. Keep its result for the model and for retries. */
function completed(outcome: ActionOutcome | undefined): boolean {
  if (!outcome?.ok) return false;
  const result = parsed(outcome.content);
  return !(typeof result === "object" && result !== null && "done" in result && result.done === false);
}

export const approvalIdOf = (runId: string): string => `approval_${runId}`;
const approvalKey = (approvalId: string): string => `approval:${approvalId}`;

export class Run implements AgentRun {
  readonly messages: ModelMessage[] = [];
  readonly #deps: EngineDeps;
  readonly #input: MessageInput | DecisionInput | ActionInput;
  readonly #ref: ConversationRef;
  readonly #language: Language;
  readonly #logger: Logger;
  readonly #tracer: Tracer;
  readonly #stopper = new AbortController();
  readonly #signal: AbortSignal;
  /** The one of whoever asked for this run. */
  readonly #outer: AbortSignal | undefined;
  #started = false;
  #timedOut = false;

  #tools: ReadonlyMap<string, RegisteredTool> = new Map();
  #spending: Spending | undefined;
  /** The history, repaired. What this run adds is in `messages`. */
  #history: ModelMessage[] = [];
  /** The history as the model reads it. */
  #fitted: ModelMessage[] | undefined;
  /** What an earlier attempt of this same run did and this one has not asked for yet. */
  #previous: ActionRecord[] = [];
  /** Actions of the earlier requests of the conversation. */
  #earlier: ActionRecord[] = [];
  /** Results of the actions of this run, by fingerprint: the same action is not done twice. */
  readonly #finished = new Map<string, ActionOutcome>();
  readonly #sameCalls = new Map<string, number>();
  readonly #badCalls = new Map<string, number>();
  /** Two mistakes in the same step are one: the model has not read the first error yet. */
  readonly #badThisStep = new Set<string>();
  /** The message, as the model may read it. Absent when the run is a decision of the staff. */
  readonly #message: CheckedMessage | undefined;
  /** It tried to give orders, so the model gets no second chance to say something that cannot be said. */
  #isSuspicious = false;
  /** Sent to the model with the next request, and never saved: it quotes something that is not true. */
  #correction: ModelMessage | undefined;
  /** With the name of the tool, for the check of "it is done". */
  readonly #actions: string[] = [];
  #citations = new CitationBook([]);
  #toolCalls = 0;
  #steps = 0;
  #text = "";
  /** For the person who takes over. */
  readonly #done: string[] = [];
  /** Done, and the customer has not been told yet. */
  #untold: string[] = [];
  #waitingForStaff: PendingApproval | undefined;
  /** For `report`: the last tool that ran, with its result as it gave it. */
  #ran: { tool: string; input: unknown; data: unknown } | undefined;
  #ending: Ending | undefined;
  #summary = "";

  constructor(deps: EngineDeps, input: MessageInput | DecisionInput | ActionInput) {
    const { blueprint, conversationId, runId } = input;
    const { tenantId } = blueprint;
    this.#deps = deps;
    this.#input = input;
    this.#ref = { tenantId, conversationId };
    this.#logger = deps.logger.child("engine", { tenantId, conversationId, runId });
    this.#tracer = new Tracer({
      ids: { tenantId, conversationId, runId },
      sink: deps.trace,
      logger: this.#logger,
      showValues: deps.options?.traceValues ?? false,
    });
    const outer = "signal" in input ? input.signal : undefined;
    this.#outer = outer;
    this.#signal = outer === undefined ? this.#stopper.signal : AbortSignal.any([outer, this.#stopper.signal]);

    this.#message = "message" in input ? deps.guards.checkMessage(input.message) : undefined;
    const spoken = this.#message?.language ?? input.language;
    this.#language = blueprint.languages.includes(spoken) ? spoken : (blueprint.languages[0] ?? "en");
  }

  [Symbol.asyncIterator](): AsyncIterator<AgentEvent> {
    if (this.#started) throw new AppError("internal", "The events of a run can be read only once");
    this.#started = true;
    return this.#events();
  }

  async *#events(): AsyncGenerator<AgentEvent, void, undefined> {
    const timer = setTimeout(() => {
      this.#timedOut = true;
      this.#stopper.abort(new AppError("timeout", "The run took too long"));
    }, this.#input.blueprint.limits.timeoutMs);
    try {
      let ending: Ending;
      try {
        ending = yield* this.#play();
      } catch (error) {
        ending = this.#endingFor(error);
      }
      yield* this.#close(ending);
    } finally {
      clearTimeout(timer);
      // Nothing may keep working for a run that ended, also when the reader left halfway.
      this.#stopper.abort();
    }
  }

  // ---------------------------------------------------------------- the loop

  async *#play(): AsyncGenerator<AgentEvent, Ending, undefined> {
    const { blueprint, runId, history } = this.#input;
    if (this.#signal.aborted) throw abortError(this.#signal);

    this.#tools = this.#deps.tools.forAgent(blueprint);
    this.#spending = new Spending({
      limitUsd: blueprint.limits.maxCostUsd,
      prices: this.#deps.prices,
      expectedModel: this.#deps.expectedModel,
      logger: this.#logger,
    });
    const records = await this.#deps.ledger.ofConversation(this.#ref);
    this.#previous = records.filter((record) => record.runId === runId);
    this.#earlier = records.filter((record) => record.runId !== runId);
    const { messages, unfinished } = repairHistory(history);
    this.#history = messages;
    this.#citations = new CitationBook(messages);

    if ("call" in this.#input) return yield* this.#playAction(this.#input);

    const opened = yield* this.#open(unfinished);
    if (opened !== undefined) return opened;

    while (this.#steps < blueprint.limits.maxSteps) {
      const answer = yield* this.#askModel(this.#spending);
      if ("stop" in answer) return answer;

      const { text, calls, problem } = answer;
      if (problem === undefined || text !== "" || calls.length > 0) append(this.messages, { role: "assistant", text, toolCalls: calls });
      if (calls.length === 0) {
        if (problem === undefined || answer.reason === "refused") return this.#finishAnswer(answer);
        const safe = this.#correct(problem, answer);
        if (safe !== undefined) return safe;
        continue;
      }
      const ending = yield* this.#runCalls(answer.calls);
      if (ending !== undefined) return ending;
    }
    return this.#limit("steps");
  }

  /**
   * One action of a model that is not ours. The limits of an answer count here since the customer last spoke, which
   * is what one run is for our own model.
   */
  async *#playAction({ said, call, runId }: ActionInput): AsyncGenerator<AgentEvent, Ending, undefined> {
    const { approvals, guards } = this.#deps;
    const { text, rejected } = guards.checkMessage(said);
    const heard = rejected === "too_long" ? said.slice(0, FIRST_CHARS) : text;
    if (heard === "") this.#countAgain();
    else {
      this.messages.push({ role: "user", parts: [{ type: "text", text: heard }] });
      this.#noteSignals("customer", guards.signalsIn(heard));
    }
    const repeated = this.#previous.find(({ key }) => key.startsWith("approval:"));
    if (repeated !== undefined) return this.#recover(repeated) ?? { stop: "completed" };

    const pending = await approvals.get(this.#ref);
    if (pending?.id === approvalIdOf(runId)) return { stop: "waiting_approval", approval: pending };
    const byCustomer = pending?.by === "customer" ? pending : undefined;
    const forPerson = await this.#forPerson(heard, byCustomer);
    if (forPerson !== undefined) return forPerson;

    const isYes = call.name === CONFIRM_ACTION;
    if (byCustomer !== undefined) {
      const isSame = byCustomer.tool === call.name && this.#fingerprintOfCall(call) === fingerprintOf(byCustomer.tool, byCustomer.input);
      const reply = isYes || isSame ? readReply(heard) : "other";
      const taken = await approvals.take(this.#ref, byCustomer.id);
      this.#record({ kind: "approval", name: byCustomer.tool, ok: taken !== null && reply === "yes", detail: { by: "customer", reply } });
      if (taken !== null && reply === "yes" && !this.#isExpired(taken)) return (yield* this.#runApproved(taken)) ?? { stop: "completed" };
      if (isYes) return this.#refuse(call, `Nothing was done: ${reply === "yes" ? "it is too late for that yes" : reply === "no" ? "the customer said no" : "the customer did not say yes"}. If they still want it, ask for the action again with the right details.`);
    }
    if (isYes) return this.#refuse(call, "Nothing was done: there is nothing waiting for a yes.");
    return (yield* this.#runCalls([withSafeName({ id: this.#callIdFor(runId), ...call })], true)) ?? { stop: "completed" };
  }

  #refuse(call: ActionInput["call"], content: string): Ending {
    this.#resolve({ id: this.#input.runId, tool: call.name, input: call.input }, { ok: false, content });
    return { stop: "completed" };
  }

  #fingerprintOfCall({ name, input }: ActionInput["call"]): string | undefined {
    const parsed = this.#tools.get(name)?.tool.input.safeParse(input);
    return parsed?.success === true ? fingerprintOf(name, parsed.data) : undefined;
  }

  /** What was asked since the customer spoke counts for the limits, as if it were this same run. */
  #countAgain(): void {
    const since = this.#history.slice(this.#history.findLastIndex(({ role }) => role === "user") + 1);
    for (const call of since.flatMap((message) => (message.role === "assistant" ? message.toolCalls : []))) {
      if (call.name === CONFIRM_ACTION) continue;
      this.#toolCalls++;
      const fingerprint = this.#fingerprintOfCall(call);
      if (fingerprint === undefined) this.#badCalls.set(call.name, (this.#badCalls.get(call.name) ?? 0) + 1);
      else this.#sameCalls.set(fingerprint, (this.#sameCalls.get(fingerprint) ?? 0) + 1);
    }
  }

  /** How an action ended. Complete once the events end. */
  report(): ActionReport {
    const { call } = this.#input as ActionInput;
    const { stop, approval, handoff } = this.#ending ?? { stop: "failed" };
    const last = this.messages.findLast(({ role }) => role === "tool");
    const outcome = last?.role === "tool" ? last.results.at(-1) : undefined;
    const status = { completed: this.#ran === undefined ? "not_done" : "done", waiting_approval: approval?.by === "staff" ? "needs_staff" : "needs_yes", handed_off: "handed_off", limit_reached: "limit_reached", failed: "not_done", cancelled: "not_done" } as const;
    return {
      status: status[stop],
      tool: this.#ran?.tool ?? approval?.tool ?? call.name,
      ...(this.#ran !== undefined ? { input: this.#ran.input, data: this.#ran.data } : approval !== undefined ? { input: approval.input } : {}),
      ...(this.#ran === undefined && outcome !== undefined ? { reason: outcome.content } : {}),
      text: this.#text,
      ...(approval === undefined ? {} : { description: approval.description }),
      ...(handoff === undefined ? {} : { handoff: { reason: handoff.reason, summary: this.#summary } }),
      messages: structuredClone(this.messages),
    };
  }

  /** One chance to say it well. Undefined: the model is asked again. */
  #correct(problem: AnswerProblem, { withheld, text }: Answer): Ending | undefined {
    if (this.#correction !== undefined || this.#isSuspicious) return { stop: "completed", text: TEXTS[SAFE_ANSWER[problem.code]][this.#language] };
    const note = correctionNote({ problem: problem.message, withheld, said: text, language: this.#language });
    this.#correction = { role: "user", parts: [{ type: "text", text: note }] };
    return undefined;
  }

  #finishAnswer({ text, reason }: Pick<Answer, "text" | "reason">): Ending {
    if (reason === "refused") return { stop: "completed", text: TEXTS.refused[this.#language] };
    if (reason === "max_tokens") return { stop: "completed", text: TEXTS.cutShort[this.#language] };

    const { maxUnanswered } = this.#input.blueprint.handoff;
    const turn = [...this.#history, ...this.messages];
    // Counted only when this turn searched and found nothing: "thank you" after two failures is not a third one.
    const [now, before] = [unansweredInARow(turn), unansweredInARow(this.#history)];
    if (now > before && now >= Math.max(1, maxUnanswered)) return { stop: "handed_off", handoff: { reason: "not_in_knowledge" } };

    // With something done and not told, `#close` has what to say.
    const isSilent = text.trim() === "" && this.#untold.length === 0;
    return isSilent ? { stop: "completed", text: TEXTS.silent[this.#language] } : { stop: "completed" };
  }

  #limit(name: string): Ending {
    this.#logger.warn("Limit reached", { limit: name });
    this.#record({ kind: "guard", name: `limit_${name}`, ok: false });
    return { stop: "limit_reached", text: TEXTS.limit[this.#language] };
  }

  #endingFor(cause: unknown): Ending {
    if (this.#timedOut) return this.#limit("time");
    if (this.#outer?.aborted) return { stop: "cancelled" };
    this.#logger.error("Run failed", { error: toAppError(cause) });
    return { stop: "failed", text: TEXTS.failed[this.#language] };
  }

  /** The last words of the run. Every way to end passes through here. */
  async *#close(ending: Ending): AsyncGenerator<AgentEvent, void, undefined> {
    const { blueprint, runId } = this.#input;
    const { stop, handoff, approval } = ending;
    this.#ending = ending;
    // Whoever asked for the action tells it with its result.
    if ("call" in this.#input) this.#untold = [];
    let text = ending.text ?? "";

    if (handoff !== undefined) {
      const summary = handoffSummary(
        {
          wants: handoff.wants?.trim() || this.#lastRequest(),
          done: [...this.#earlier.filter(({ outcome }) => completed(outcome)).map(({ tool, input }) => this.#nameOf(tool, input)), ...this.#done],
          missing: handoff.missing ?? [],
        },
        this.#language,
      );
      this.#record({ kind: "handoff", name: handoff.reason, ok: true });
      this.#summary = summary;
      yield { type: "handoff", reason: handoff.reason, summary };
      text = blueprint.handoff.message[this.#language];
    }
    if (approval !== undefined) {
      yield { type: "approval_needed", approval };
      text = approvalQuestion(approval, this.#language);
    }
    if (stop !== "cancelled") {
      text = [doneNotice(this.#untold, this.#language), text].filter((part) => part !== "").join(" ");
    }
    if (text !== "") {
      yield* this.#say(text, true);
      append(this.messages, { role: "assistant", text, toolCalls: [] });
    }

    const { rejected } = this.#citations;
    if (rejected.length > 0) {
      this.#logger.warn("The model cited sources that do not exist: they were removed", { numbers: rejected });
      this.#record({ kind: "guard", name: "unknown_citation", ok: false, detail: { numbers: rejected } });
    }

    await this.#tracer.flush();
    yield {
      type: "finished",
      result: {
        runId,
        stop,
        text: this.#text,
        citations: this.#citations.cited,
        usage: { ...(this.#spending?.usage ?? { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }) },
        costUsd: this.#spending?.costUsd ?? 0,
        steps: this.#steps,
      },
    };
  }

  /** All the text of a run passes here, so the pieces joined are exactly the final text. */
  *#say(delta: string, startsParagraph: boolean): Generator<AgentEvent, void, undefined> {
    if (startsParagraph && this.#text !== "") {
      this.#text += "\n\n";
      yield { type: "text", delta: "\n\n" };
    }
    this.#text += delta;
    yield { type: "text", delta };
  }

  #lastRequest(): string {
    const lastUser = [...this.#history, ...this.messages].findLast(({ role }) => role === "user");
    return lastUser === undefined ? "" : textOf(lastUser);
  }

  // ---------------------------------------------------------------- how a run starts

  /** Deals by code with everything that does not need the model. Undefined: now it is its turn. */
  async *#open(unfinished: readonly ToolCall[]): AsyncGenerator<AgentEvent, Ending | undefined, undefined> {
    if (unfinished.length > 0) {
      const last = this.#history.at(-1);
      const lost = last?.role === "tool" ? last.results.filter(({ callId }) => unfinished.some(({ id }) => id === callId)) : [];
      // The stored history does not have these results: they belong to what this run adds.
      if (last?.role === "tool") last.results = last.results.filter((result) => !lost.includes(result));
      if (last?.role === "tool" && last.results.length === 0) this.#history.pop();
      this.messages.push({ role: "tool", results: lost });
    }

    const input = this.#input;
    const repeated = this.#previous.find(({ key }) => key.startsWith("approval:"));
    const lostAction = unfinished.find(({ name }) => this.#tools.get(name)?.tool.effect === "external");

    if (this.#message !== undefined) {
      const { text, rejected, notes } = this.#message;
      this.messages.push({ role: "user", parts: [{ type: "text", text: rejected === undefined ? text : UNREADABLE[rejected] }] });
      const signals = this.#deps.guards.signalsIn(text);
      this.#isSuspicious = signals.length > 0;
      this.#noteSignals("customer", [...notes, ...signals, ...(rejected === undefined ? [] : [rejected])]);
    }
    if (lostAction !== undefined) {
      return { stop: "handed_off", handoff: { reason: "tool_failed", missing: [this.#toCheck(lostAction.name, lostAction.input)] } };
    }
    if (repeated !== undefined) return this.#recover(repeated);
    if ("message" in input) return yield* this.#openMessage(input);
    return "approvalId" in input ? yield* this.#openDecision(input) : undefined;
  }

  /** Written down for whoever looks at the trace. Nothing is allowed or refused because of them. */
  #noteSignals(from: string, signals: readonly string[]): void {
    if (signals.length > 0) this.#record({ kind: "guard", name: "signals", ok: false, detail: { from, signals } });
  }

  async *#openMessage({ message: written, sentAt, askedAt, runId }: MessageInput): AsyncGenerator<AgentEvent, Ending | undefined, undefined> {
    const { approvals, clock } = this.#deps;
    const { text: message = "", rejected } = this.#message ?? {};
    const pending = await approvals.get(this.#ref);

    // This same message created it in an earlier attempt, so it cannot be the answer to it.
    if (pending?.id === approvalIdOf(runId)) return { stop: "waiting_approval", approval: pending };

    const byCustomer = pending?.by === "customer" ? pending : undefined;
    const forPerson = await this.#forPerson(rejected === undefined ? message : written.slice(0, FIRST_CHARS), byCustomer);
    if (forPerson !== undefined) return forPerson;

    if (rejected !== undefined) return { stop: "completed", text: TEXTS[rejected === "empty" ? "empty" : "tooLong"][this.#language] };

    if (pending !== null && byCustomer === undefined) {
      if (this.#isExpired(pending)) await approvals.take(this.#ref, pending.id);
      else {
        this.#waitingForStaff = pending;
        this.#resolve(pending, { ok: true, content: "Still waiting for the team to approve it. Nothing was done yet." }, "before");
      }
      return undefined;
    }
    if (byCustomer === undefined) return undefined;

    const isLate = [sentAt, askedAt].some((at) => at !== undefined && this.#wasWrittenBefore(at, byCustomer));
    const reply = isLate ? "other" : readReply(message);
    const taken = await approvals.take(this.#ref, byCustomer.id);
    this.#record({ kind: "approval", name: byCustomer.tool, ok: taken !== null && reply === "yes", detail: { by: "customer", reply } });

    // Somebody answered it a moment ago: the same "yes" sent twice.
    if (taken === null) return reply === "other" ? undefined : { stop: "completed", text: TEXTS.alreadyDecided[this.#language] };
    if (reply === "other") {
      const content = "Not done and no longer waiting: the customer answered something else. If they still want it, call the tool again with the new details.";
      this.#resolve(taken, { ok: true, content }, "before");
      return undefined;
    }
    if (reply === "no") {
      this.#resolve(taken, { ok: true, content: "The customer said no. Nothing was done." });
      return undefined;
    }
    if (this.#isExpired(taken)) {
      this.#logger.info("Approval expired", { approvalId: taken.id, now: clock.now().toISOString() });
      this.#resolve(taken, { ok: true, content: "The confirmation came too late and nothing was done. Check again and call the tool again if they still want it." });
      return undefined;
    }
    return yield* this.#runApproved(taken);
  }

  /** By code, so it works also when the model does not want to. What was waiting for a yes is for that person now. */
  async #forPerson(message: string, waiting: PendingApproval | undefined): Promise<Ending | undefined> {
    const wantsPerson = asksForPerson(message);
    if (!wantsPerson && sensitiveTopic(message, this.#input.blueprint.handoff.sensitiveTopics) === undefined) return undefined;
    if (waiting !== undefined) await this.#deps.approvals.take(this.#ref, waiting.id);
    return { stop: "handed_off", handoff: { reason: wantsPerson ? "customer_asked" : "sensitive_topic", missing: waiting === undefined ? [] : [waiting.description] } };
  }

  async *#openDecision({ approvalId, approved }: DecisionInput): AsyncGenerator<AgentEvent, Ending | undefined, undefined> {
    const pending = await this.#deps.approvals.get(this.#ref);
    // What the customer must confirm is not for the staff to accept.
    const isTheirs = pending?.id === approvalId && pending.by === "staff";
    const taken = isTheirs ? await this.#deps.approvals.take(this.#ref, approvalId) : null;
    this.#record({ kind: "approval", name: pending?.tool ?? "none", ok: taken !== null && approved, detail: { by: "staff", approved } });

    // Already used, replaced or never existed. There is nothing to do and nothing to tell the customer.
    if (taken === null) return { stop: "completed" };
    if (!approved) {
      this.#resolve(taken, { ok: true, content: "The team did not approve it. Nothing was done." });
      return undefined;
    }
    if (this.#isExpired(taken)) {
      this.#resolve(taken, { ok: true, content: "The approval came too late and nothing was done." });
      return undefined;
    }
    return yield* this.#runApproved(taken);
  }

  /** Not the id that the model gave: that call already has a result. Short, because some providers limit its length. */
  #callIdFor(approvalId: string): string {
    return `call_${createHash("sha256").update(`${approvalId} ${this.#input.runId}`).digest("hex").slice(0, 24)}`;
  }

  #isExpired({ expiresAt }: PendingApproval): boolean {
    // Written this way so a date that cannot be read counts as expired.
    return !(Date.parse(expiresAt) > this.#deps.clock.now().getTime());
  }

  #approvalMs(by: "customer" | "staff"): number {
    return this.#deps.options?.approvalMs?.[by] ?? (by === "customer" ? 30 * 60_000 : 24 * 60 * 60_000);
  }

  /** Channels deliver late and out of order. Some give the time only in seconds, hence the margin. */
  #wasWrittenBefore(sentAt: string, approval: PendingApproval): boolean {
    const askedAt = Date.parse(approval.expiresAt) - this.#approvalMs(approval.by);
    return Date.parse(sentAt) + 1000 <= askedAt;
  }

  /** Runs exactly what was approved. The model is not asked again. */
  async *#runApproved(approval: PendingApproval): AsyncGenerator<AgentEvent, Ending | undefined, undefined> {
    const tool = this.#tools.get(approval.tool)?.tool;
    if (tool === undefined) {
      this.#resolve(approval, { ok: false, content: "That action is no longer available. Nothing was done." });
      return undefined;
    }
    this.#toolCalls++;
    const callId = this.#callIdFor(approval.id);
    const { input, description } = approval;
    const fingerprint = fingerprintOf(tool.name, input);
    const started = this.#deps.clock.now();
    yield { type: "tool_started", tool: tool.name, callId };
    const performed = await this.#perform({ call: { id: callId, name: tool.name, input }, tool, input, fingerprint }, approvalKey(approval.id), description);
    this.#resolve(approval, performed.outcome);
    yield this.#toolFinished(tool.name, callId, performed, started);
    return performed.unknown ? this.#unknownEnding(tool.name, input) : undefined;
  }

  /** This run was cut after acting on an approval, and it is being processed again. */
  #recover({ tool, input, outcome, key }: ActionRecord): Ending | undefined {
    const id = key.slice("approval:".length);
    if (outcome === undefined) {
      this.#resolve({ id, tool, input }, { ok: false, content: UNKNOWN });
      return this.#unknownEnding(tool, input);
    }
    this.#finished.set(fingerprintOf(tool, input), outcome);
    this.#previous = this.#previous.filter((record) => record.key !== key);
    if (outcome.ok) {
      if (completed(outcome)) this.#markDone(tool, input);
      this.#ran = { tool, input, data: parsed(outcome.content) };
    }
    this.#resolve({ id, tool, input }, outcome);
    return undefined;
  }

  /**
   * Tells the model how an approval ended, as the result of its call. `before` puts it ahead of the message
   * of the customer, when that message is a new request and not the answer.
   */
  #resolve(approval: Pick<PendingApproval, "id" | "tool" | "input">, outcome: ActionOutcome, position: "after" | "before" = "after"): void {
    const callId = this.#callIdFor(approval.id);
    const pair: ModelMessage[] = [
      { role: "assistant", text: "", toolCalls: [{ id: callId, name: approval.tool, input: approval.input }] },
      { role: "tool", results: [{ callId, ...outcome }] },
    ];
    const at = position === "before" ? this.messages.findLastIndex(({ role }) => role === "user") : this.messages.length;
    this.messages.splice(at, 0, ...pair);
  }

  // ---------------------------------------------------------------- the model

  /**
   * What the customer reads goes out sentence by sentence, each one already checked. From the first one with a
   * problem on, nothing else of this step is shown: so nothing that was read is ever taken back.
   */
  async *#askModel(spending: Spending): AsyncGenerator<AgentEvent, Answer | Ending, undefined> {
    const { model, clock, guards, options = {} } = this.#deps;
    const { blueprint } = this.#input;
    this.#fitted ??= await this.#fit(options.maxHistoryChars ?? 24_000);
    const messages = structuredClone(this.#fitted);
    for (const message of this.messages) append(messages, structuredClone(message));
    if (this.#correction !== undefined) messages.push(this.#correction);

    const request: Omit<ModelRequest, "maxOutputTokens"> = {
      system: buildSystemPrompt(blueprint, clock.now()),
      messages,
      tools: [...[...this.#tools.values()].map(({ definition }) => definition), requestHumanDefinition],
      tier: "smart",
    };
    this.#steps++;
    const answer = guards.openAnswer(this.#evidence(request.system));

    for (let attempt = 1; ; attempt++) {
      if (this.#signal.aborted) throw abortError(this.#signal);
      const quote = spending.quote(request, options.maxOutputTokens ?? 1000);
      if (quote === undefined) return this.#limit("cost");
      const reservation = await this.#deps.reserveBudget(this.#ref.tenantId, quote.estimatedUsd);
      if (reservation === null) return this.#limit("daily_budget");

      const startedAt = clock.now();
      let text = "";
      /** What the model wrote, also what the customer does not see. It is all paid. */
      let written = "";
      const passages = new Passages();
      let problem: AnswerProblem | undefined;
      let withheld = "";
      /** The space after a sentence goes with the next one, that may never come. */
      let space = "";
      const show = function* (this: Run, ready: readonly string[]): Generator<AgentEvent, void, undefined> {
        for (const passage of ready) {
          problem ??= answer.check(passage, this.#text);
          if (problem !== undefined) {
            withheld += passage;
            continue;
          }
          // Asked to go on, a model can start again.
          if (this.#correction !== undefined && passage.trim() !== "" && this.#text.includes(passage.trim())) continue;
          const clean = this.#citations.clean(passage);
          const said = clean.trimEnd();
          if (said !== "") {
            const delta = text === "" ? said : space + said;
            const isFirst = text === "";
            space = "";
            text += delta;
            yield* this.#say(delta, isFirst);
          }
          space += clean.slice(said.length);
        }
      }.bind(this);
      const calls: ToolCall[] = [];
      let cost: number | undefined;
      let waitMs = (options.retryDelayMs ?? 500) * attempt;
      try {
        for await (const event of model.stream({ ...request, maxOutputTokens: quote.maxOutputTokens }, this.#signal)) {
          if (event.type === "text") {
            written += event.delta;
            yield* show(passages.push(event.delta));
          } else if (event.type === "tool_call") {
            calls.push(withSafeName(event.call));
          } else {
            cost = spending.charge(event.usage, event.model);
            const rest = passages.end();
            // Cut by its length, the last word can be half of a figure.
            yield* show([event.reason === "max_tokens" ? rest.replace(/\S*$/, "") : rest]);
            if (problem !== undefined) this.#noteProblem(problem, withheld);
            this.#record({
              kind: "model",
              name: event.model,
              ok: true,
              startedAt,
              usage: event.usage,
              costUsd: cost,
              detail: { reason: event.reason, attempt, tools: calls.map(({ name }) => name), text: this.#tracer.values(text) },
            });
            if (text.trim() !== "" && problem === undefined) this.#untold = [];
            // An answer cut by its length can carry a call with half of its data.
            const complete = event.reason !== "max_tokens" && event.reason !== "refused";
            const ready = complete ? withUniqueIds(calls, this.#knownCallIds()) : [];
            return { text, calls: ready, reason: event.reason, withheld, ...(problem === undefined ? {} : { problem }) };
          }
        }
        throw new AppError("unavailable", "The model stopped before finishing its answer");
      } catch (cause) {
        const error = toAppError(cause);
        const wroteSomething = written !== "" || calls.length > 0;
        cost ??= wroteSomething || this.#signal.aborted ? spending.chargeEstimate(quote.inputTokens, written + JSON.stringify(calls)) : 0;
        this.#record({ kind: "model", name: model.name, ok: false, startedAt, costUsd: cost, detail: { error: error.code, attempt } });
        if (this.#signal.aborted) throw abortError(this.#signal);
        if (text !== "") append(this.messages, { role: "assistant", text, toolCalls: [] });
        // Once the customer has read something, trying again would say it twice.
        // A customer is waiting: a provider that asks for longer than this is not asked again in this run.
        const asked = requestedWait(cause) ?? 0;
        if (text !== "" || !error.retryable || attempt >= (options.modelAttempts ?? 2) || asked > MAX_PROVIDER_WAIT_MS) throw error;
        waitMs = Math.max(waitMs, asked);
        this.#logger.warn("The model failed: trying again", { error, attempt });
      } finally {
        // Without a cost here, the reader left in the middle of the answer.
        await this.#settle(reservation, cost ?? spending.chargeEstimate(quote.inputTokens, written));
      }
      await sleep(waitMs, this.#signal);
    }
  }

  #noteProblem({ code, message }: AnswerProblem, withheld: string): void {
    this.#logger.warn("Part of an answer was not sent", { problem: code });
    this.#record({ kind: "guard", name: code, ok: false, detail: { problem: this.#tracer.values(message), withheld: this.#tracer.values(withheld) } });
  }

  /** Everything that an answer can be based on, read again in each step because the tools add to it. */
  #evidence(system: string): AnswerEvidence {
    const all = [...this.#history, ...this.messages];
    const names = new Map(all.flatMap((message) => (message.role === "assistant" ? message.toolCalls.map(({ id, name }) => [id, name] as const) : [])));
    return {
      blueprint: this.#input.blueprint,
      system,
      results: all.flatMap((message) =>
        message.role === "tool" ? message.results.map(({ callId, ok, content }) => ({ tool: names.get(callId) ?? "", ok, content })) : [],
      ),
      sources: this.#citations.sources,
      customerMessages: all.filter(({ role }) => role === "user").map(textOf),
      done: [...this.#earlier.filter(({ outcome }) => completed(outcome)).map(({ tool, input }) => `${tool}: ${this.#nameOf(tool, input)}`), ...this.#actions],
      tools: [...this.#tools.keys(), REQUEST_HUMAN],
      now: this.#deps.clock.now(),
    };
  }

  /** A summary that fails is not a reason to leave the customer without an answer: the one made by code always works. */
  async #fit(maxChars: number): Promise<ModelMessage[]> {
    try {
      const work = (): Promise<ModelMessage[]> => fitHistory(this.#history, maxChars, this.#deps.options?.summarize);
      return await withTimeout(work, { ms: SUMMARY_TIMEOUT_MS, signal: this.#signal, what: "The summary" });
    } catch (error) {
      if (this.#signal.aborted) throw abortError(this.#signal);
      this.#logger.warn("The summary failed: the one made by code was used", { error });
      return fitHistory(this.#history, maxChars);
    }
  }

  async #settle(reservation: { settle(actualUsd: number): Promise<void> }, cost: number): Promise<void> {
    try {
      await reservation.settle(cost);
    } catch (error) {
      // The estimate stays reserved: the tenant can spend a little less today, never more.
      this.#logger.error("The real cost could not be saved", { costUsd: cost, error });
    }
  }

  #knownCallIds(): Set<string> {
    const all = [...this.#history, ...this.messages];
    return new Set(all.flatMap((message) => (message.role === "assistant" ? message.toolCalls.map(({ id }) => id) : [])));
  }

  // ---------------------------------------------------------------- the tools

  /** Reads run together. Everything else runs alone, in the order in which the model asked for it. */
  async *#runCalls(calls: readonly ToolCall[], isOfAnother = false): AsyncGenerator<AgentEvent, Ending | undefined, undefined> {
    // The calls of our model are already in its answer.
    if (isOfAnother) this.messages.push({ role: "assistant", text: "", toolCalls: [...calls] });
    const outcomes = new Map<string, ActionOutcome>();
    const reads: ReadyCall[] = [];
    this.#badThisStep.clear();
    try {
      for (const call of calls) {
        if (this.#signal.aborted) throw abortError(this.#signal);
        if (call.name === REQUEST_HUMAN) {
          yield* this.#runReads(reads.splice(0), outcomes);
          outcomes.set(call.id, { ok: true, content: "A person will take over." });
          const { reason, summary } = requestHumanInput.catch({ reason: "customer_asked", summary: "" }).parse(call.input);
          return { stop: "handed_off", handoff: { reason, wants: summary } };
        }
        const next = this.#check(call);
        if (!("problem" in next) && next.tool.effect === "read" && next.tool.approval === "none") {
          reads.push(next);
          continue;
        }
        yield* this.#runReads(reads.splice(0), outcomes);
        if ("problem" in next) {
          outcomes.set(call.id, { ok: false, content: next.problem });
          if (next.ending !== undefined) return next.ending;
          continue;
        }
        const ending = yield* this.#act(next, outcomes);
        if (ending !== undefined) return ending;
      }
      yield* this.#runReads(reads.splice(0), outcomes);
      return undefined;
    } finally {
      // Whatever happened, the history never keeps a call without its result.
      const results = calls.map(({ id }): ToolOutcome => ({ callId: id, ...(outcomes.get(id) ?? { ok: false, content: NOT_RUN }) }));
      this.messages.push({ role: "tool", results });
    }
  }

  /** Everything that can be decided before running: limits, permissions, loops and the shape of the input. */
  #check(call: ToolCall): ReadyCall | { problem: string; ending?: Ending } {
    if (++this.#toolCalls > this.#input.blueprint.limits.maxToolCalls) return { problem: NOT_RUN, ending: this.#limit("tool_calls") };

    const tool = this.#tools.get(call.name)?.tool;
    if (tool === undefined) {
      this.#logger.warn("The model asked for a tool that this agent does not have", { tool: call.name });
      return this.#badCall(call, `There is no tool called "${call.name}". Use only the tools you were given.`, "unknown_tool");
    }
    const parsed = tool.input.safeParse(call.input);
    if (!parsed.success) return this.#badCall(call, `Invalid input. Nothing was done.\n${z.prettifyError(parsed.error)}`, "invalid_input");
    this.#badCalls.delete(call.name);

    const fingerprint = fingerprintOf(tool.name, parsed.data);
    const times = (this.#sameCalls.get(fingerprint) ?? 0) + 1;
    this.#sameCalls.set(fingerprint, times);
    if (times >= MAX_SAME_CALL) return { problem: NOT_RUN, ending: this.#limit("repeated_call") };

    return { call, tool, input: parsed.data, fingerprint };
  }

  #badCall(call: ToolCall, problem: string, error: string): { problem: string; ending?: Ending } {
    const times = (this.#badCalls.get(call.name) ?? 0) + (this.#badThisStep.has(call.name) ? 0 : 1);
    this.#badThisStep.add(call.name);
    this.#badCalls.set(call.name, times);
    this.#record({ kind: "tool", name: call.name, ok: false, detail: { error, input: this.#tracer.values(call.input) } });
    if (times < MAX_BAD_CALLS) return { problem };
    return { problem, ending: { stop: "handed_off", handoff: { reason: "tool_failed" } } };
  }

  async *#runReads(reads: readonly ReadyCall[], outcomes: Map<string, ActionOutcome>): AsyncGenerator<AgentEvent, void, undefined> {
    const started = this.#deps.clock.now();
    for (const { tool, call } of reads) yield { type: "tool_started", tool: tool.name, callId: call.id };
    const running = new Map(
      reads.map((ready) => {
        const work = this.#perform(ready, this.#keyFor(ready)).then(
          (performed) => ({ ready, performed }),
          (error: unknown) => ({ ready, error }),
        );
        return [ready.call.id, work] as const;
      }),
    );
    while (running.size > 0) {
      const finished = await Promise.race(running.values());
      const { call, tool } = finished.ready;
      running.delete(call.id);
      if ("error" in finished) throw finished.error;
      outcomes.set(call.id, finished.performed.outcome);
      yield this.#toolFinished(tool.name, call.id, finished.performed, started);
    }
  }

  async *#act(ready: ReadyCall, outcomes: Map<string, ActionOutcome>): AsyncGenerator<AgentEvent, Ending | undefined, undefined> {
    const { call, tool, input, fingerprint } = ready;
    const known = this.#finishedBefore(fingerprint);
    if (known !== undefined) {
      if (known.ok) this.#ran = { tool: tool.name, input, data: parsed(known.content) };
      outcomes.set(call.id, { ok: known.ok, content: `This was already asked in this conversation and was not repeated. Its result: ${known.content}` });
      return undefined;
    }
    // An earlier request tried exactly this and nobody knows how it ended.
    const isOpen = this.#earlier.some((record) => record.outcome === undefined && fingerprintOf(record.tool, record.input) === fingerprint);
    if (isOpen) {
      outcomes.set(call.id, { ok: false, content: UNKNOWN });
      return this.#unknownEnding(tool.name, input);
    }
    if (tool.approval !== "none") return this.#askApproval(ready, tool.approval, outcomes);

    const isDoubtful = (record: ActionRecord): boolean =>
      record.tool === tool.name && record.key !== this.#keyFor(ready) && record.outcome?.ok !== false;
    if (tool.effect === "external" && this.#previous.some(isDoubtful)) {
      // An earlier attempt of this run already used this tool with other words. It may be the same request.
      outcomes.set(call.id, { ok: false, content: UNKNOWN });
      return this.#unknownEnding(tool.name, input);
    }

    const started = this.#deps.clock.now();
    yield { type: "tool_started", tool: tool.name, callId: call.id };
    const performed = await this.#perform(ready, this.#keyFor(ready));
    outcomes.set(call.id, performed.outcome);
    // What was read before may have changed: reading it again is not a loop.
    this.#sameCalls.clear();
    this.#sameCalls.set(fingerprint, 1);
    yield this.#toolFinished(tool.name, call.id, performed, started);
    return performed.unknown ? this.#unknownEnding(tool.name, input) : undefined;
  }

  #keyFor({ fingerprint }: ReadyCall): string {
    return `${this.#input.runId}:${fingerprint}`;
  }

  #finishedBefore(fingerprint: string): ActionOutcome | undefined {
    const key = `${this.#input.runId}:${fingerprint}`;
    const earlier = this.#previous.find((record) => record.key === key);
    if (earlier?.outcome !== undefined) {
      this.#previous = this.#previous.filter((record) => record !== earlier);
      this.#finished.set(fingerprint, earlier.outcome);
      if (completed(earlier.outcome)) this.#markDone(earlier.tool, earlier.input);
    }
    return this.#finished.get(fingerprint);
  }

  /** Stops here. What is stored is the validated input, and that is what will run. */
  async #askApproval(
    { call, tool, input }: ReadyCall,
    by: PendingApproval["by"],
    outcomes: Map<string, ActionOutcome>,
  ): Promise<Ending | undefined> {
    if (this.#waitingForStaff !== undefined) {
      outcomes.set(call.id, { ok: false, content: "Not done: another request is waiting for the team, and only one can wait at a time." });
      return undefined;
    }
    const description = this.#describe(tool, input);
    if (description === undefined) {
      // Nobody can approve what cannot be read.
      outcomes.set(call.id, { ok: false, content: FAILED });
      return undefined;
    }
    const approval: PendingApproval = {
      id: approvalIdOf(this.#input.runId),
      tool: tool.name,
      by,
      description,
      input,
      expiresAt: new Date(this.#deps.clock.now().getTime() + this.#approvalMs(by)).toISOString(),
    };
    await this.#deps.approvals.set(this.#ref, approval);
    const who = by === "customer" ? "the customer" : "the team";
    outcomes.set(call.id, { ok: true, content: `Waiting for ${who} to approve it. Nothing was done yet.` });
    this.#record({ kind: "approval", name: tool.name, ok: true, detail: { by, asked: true, input: this.#tracer.values(input) } });
    return { stop: "waiting_approval", approval };
  }

  /**
   * Runs a tool once. An action that reaches another system is written down before and after, and when nobody
   * knows how it ended it stays open: that is what stops the next attempt.
   */
  async #perform({ tool, input, fingerprint }: ReadyCall, key: string, approvedAs?: string): Promise<Performed> {
    const { ledger, clock, options } = this.#deps;
    const { tenantId, conversationId } = this.#ref;
    const { runId } = this.#input;
    const isExternal = tool.effect === "external";
    const isWrittenDown = isExternal || approvedAs !== undefined;
    if (this.#signal.aborted) throw abortError(this.#signal);

    if (isWrittenDown) {
      try {
        const { created, record } = await ledger.begin(tenantId, { key, conversationId, runId, tool: tool.name, input });
        if (!created) {
          if (record.outcome?.ok) this.#ran = { tool: tool.name, input, data: parsed(record.outcome.content) };
          return { outcome: record.outcome ?? { ok: false, content: UNKNOWN }, unknown: record.outcome === undefined };
        }
      } catch (error) {
        this.#logger.error("The action was not started: it could not be written down", { tool: tool.name, error });
        return { outcome: { ok: false, content: `${FAILED} Nothing was done.` }, unknown: false };
      }
    }

    let outcome: ActionOutcome;
    try {
      const output = await withTimeout(
        (signal) =>
          tool.run(input, {
            tenantId,
            conversationId,
            runId,
            idempotencyKey: key,
            clock,
            signal,
            collections: this.#input.blueprint.collections,
            customerMessages: [...this.#history, ...this.messages].filter(({ role }) => role === "user").map(textOf),
            cite: this.#citations.cite,
          }),
        { ms: tool.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS, signal: this.#signal, what: `The tool ${tool.name}` },
      );
      outcome = { ok: true, content: writeResult(output, options?.maxResultChars ?? 8000) };
      this.#ran = { tool: tool.name, input, data: output };
    } catch (cause) {
      const error = toAppError(cause);
      this.#logger.warn("Tool failed", { tool: tool.name, error });
      if (isExternal && !NOT_DONE_CODES.has(error.code)) return { outcome: { ok: false, content: UNKNOWN }, unknown: true };
      if (this.#signal.aborted) throw abortError(this.#signal);
      outcome = { ok: false, content: FAILURES[error.code] ?? FAILED };
    }

    if (isWrittenDown) {
      try {
        await ledger.finish(tenantId, key, outcome);
      } catch (error) {
        // It is done. If this run is processed again, the open record sends it to a person instead of repeating it.
        this.#logger.error("The result of an action could not be written down", { tool: tool.name, error });
      }
    }
    if (tool.effect !== "read") {
      if (isExternal || outcome.ok) this.#finished.set(fingerprint, outcome);
      if (completed(outcome)) this.#markDone(tool.name, input, approvedAs);
    }
    return { outcome, unknown: false };
  }

  #toolFinished(tool: string, callId: string, { outcome, unknown }: Performed, startedAt: Date): AgentEvent {
    const detail = { ...(unknown ? { unknown } : {}), result: this.#tracer.values(outcome.content) };
    this.#record({ kind: "tool", name: tool, ok: outcome.ok, startedAt, detail });
    this.#noteSignals(tool, this.#deps.guards.signalsIn(outcome.content));
    return { type: "tool_finished", tool, callId, ok: outcome.ok, ms: this.#msSince(startedAt) };
  }

  #describe(tool: Tool, input: unknown): string | undefined {
    try {
      return tool.describe?.(input, this.#language).trim() || undefined;
    } catch (error) {
      this.#logger.error("`describe` failed", { tool: tool.name, error });
      return undefined;
    }
  }

  #markDone(name: string, input: unknown, description?: string): void {
    const tool = this.#tools.get(name)?.tool;
    const readable = description ?? (tool === undefined ? undefined : this.#describe(tool, input));
    this.#done.push(readable ?? name);
    this.#actions.push(`${name}: ${readable ?? ""}`);
    // The name of a tool is not something to show to a customer.
    if (readable !== undefined) this.#untold.push(readable);
  }

  /** For the staff: the description of the action, or at least the name of the tool. */
  #nameOf(name: string, input: unknown): string {
    const tool = this.#tools.get(name)?.tool;
    return (tool === undefined ? undefined : this.#describe(tool, input)) ?? name;
  }

  #toCheck(name: string, input: unknown): string {
    const what = this.#nameOf(name, input);
    return this.#language === "es" ? `comprobar si esto se hizo: ${what}` : `check whether this was done: ${what}`;
  }

  #unknownEnding(tool: string, input: unknown): Ending {
    return { stop: "handed_off", handoff: { reason: "tool_failed", missing: [this.#toCheck(tool, input)] } };
  }

  // ---------------------------------------------------------------- the trace

  #msSince(start: Date): number {
    return Math.max(0, this.#deps.clock.now().getTime() - start.getTime());
  }

  #record(step: {
    kind: "model" | "tool" | "guard" | "approval" | "handoff";
    name: string;
    ok: boolean;
    startedAt?: Date;
    usage?: { inputTokens: number; outputTokens: number; cachedInputTokens: number };
    costUsd?: number;
    detail?: Record<string, unknown>;
  }): void {
    const { startedAt = this.#deps.clock.now(), detail = {}, ...rest } = step;
    this.#tracer.record({ ...rest, startedAt: startedAt.toISOString(), ms: this.#msSince(startedAt), detail });
  }
}

/** Some models repeat ids, or leave them empty, and then a result could be read as the answer to another call. */
function withUniqueIds(calls: readonly ToolCall[], known: Set<string>): ToolCall[] {
  return calls.map((call, index) => {
    let id = call.id === "" ? `call_${index + 1}` : call.id;
    for (let copy = 2; known.has(id); copy++) id = `${call.id || "call"}_${copy}`;
    known.add(id);
    return { ...call, id };
  });
}

/** An invented name can be anything, and it ends up in the history, the trace and the log. Providers accept only this shape. */
const withSafeName = (call: ToolCall): ToolCall => ({
  ...call,
  name: call.name.replace(/[^\w-]/g, "_").slice(0, 64) || "unnamed",
});

/** A result that comes from the ledger was written as text. */
function parsed(content: string): unknown {
  try {
    return JSON.parse(content) as unknown;
  } catch {
    return content;
  }
}

function writeResult(output: unknown, maxChars: number): string {
  let text: string;
  try {
    text = typeof output === "string" ? output : (JSON.stringify(output) ?? "Done.");
  } catch {
    // It did run. Calling it a failure would make the model try again.
    return "Done, but the result cannot be shown.";
  }
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n[Cut: these are the first ${maxChars} of ${text.length} characters. Ask for something more specific to see the rest.]`;
}
