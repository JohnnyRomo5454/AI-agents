import { createHash } from "node:crypto";
import {
  AppError,
  type ActionReport,
  type ActionRunner,
  type AgentBlueprint,
  type CallRecord,
  type CallRequest,
  type CallStore,
  type Clock,
  type CrmPort,
  type Guards,
  type Language,
  type ModelMessage,
  type RawRequest,
  type TenantId,
  type TranscriptTurn,
  type VoiceEvent,
  type VoicePlatform,
  type VoiceToolReply,
} from "@ai-agents/contracts";
import { detectLanguage, retry, sleep, type Logger } from "@ai-agents/core";
import { isEmergency } from "./emergency.ts";
import { answerTo, callerWords } from "./heard.ts";
import { NOTES } from "./notes.ts";
import { PHRASES } from "./phrases.ts";
import { EMERGENCY, factsOf, leadOf, type CallFacts, type VoiceTool } from "./report.ts";
import { forSpeech } from "./speech.ts";
import { BY_WHATSAPP } from "./whatsapp.ts";

/** The person who answers when the agent cannot. */
export interface Desk {
  phone: string;
  isOpen(now: Date): boolean;
}

export interface VoiceGatewayDeps {
  tenantId: TenantId;
  blueprint: AgentBlueprint;
  runner: ActionRunner;
  store: CallStore;
  crm: CrmPort;
  guards: Guards;
  clock: Clock;
  logger: Logger;
  /** How each tool of the agent is told, by its name. */
  tools: Readonly<Record<string, VoiceTool>>;
  desk: Desk;
  /** Who answers an emergency at any hour. Absent: nobody does, and the caller only hears whom to call. */
  onDuty?: {
    phone: string;
    /**
     * What this business also attends at any hour without being a danger, such as a leak for a roofer. It reads what the
     * caller said. With the office closed, whoever asks for a person because of it is passed here.
     */
    alsoFor?: (said: string) => boolean;
  };
  /** The tools that still work when somebody asked for a person and nobody is there. */
  messageTools: readonly string[];
  source?: string;
  /** The one that the record of each call is written in. Default: English. */
  teamLanguage?: Language;
  /** When a call begins, to watch its minutes while it lasts. It has to stand repeats. */
  callStarted?: (call: CallRecord) => Promise<void>;
  /**
   * What the business does with each call: tell the team, count its minutes. It runs every time that the record is
   * written, which can be more than once, so it has to stand repeats. If it fails, the platform sends the end again.
   */
  afterCall?: (call: CallRecord, facts: CallFacts) => Promise<void>;
  /** Waits, and stops waiting when the signal aborts. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  options?: Partial<GatewayOptions>;
}

export interface GatewayOptions {
  /** After this silence somebody says "hello?". */
  answerWithinMs: number;
  /** A model that asks for more than this in one call is lost. */
  maxRequests: number;
  /** An action asked before hanging up can arrive a bit later. After this it is of nobody. */
  afterCallMs: number;
  /** A request of another process that has no result after this is of a process that died. */
  abandonedAfterMs: number;
}

const DEFAULTS: GatewayOptions = { answerWithinMs: 2500, maxRequests: 40, afterCallMs: 2 * 60_000, abandonedAfterMs: 30_000 };

/** The tool of the engine that brings the yes of the caller. */
const CONFIRM = "confirm_action";
const NOT_HEARD = "They have not heard the whole question: it was cut, or it was read with other details. Read it again exactly as it is, and wait for their answer.";
const POLL_MS = 100;

type ToolRequested = Extract<VoiceEvent, { type: "tool_requested" }>;
type Finished = CallRequest & { result: NonNullable<CallRequest["result"]> };

const hasResult = (request: CallRequest): request is Finished => request.result !== undefined;
const sameInput = (a: CallRequest | ToolRequested, b: CallRequest | ToolRequested): boolean => a.tool === b.tool && JSON.stringify(a.input ?? {}) === JSON.stringify(b.input ?? {});
/** Goes with an action that was handed off, so that the same request always gets the same answer. */
const URGENT = { isUrgent: true };
const nothingDone = (tool: string, reason: string): ActionReport => ({ status: "not_done", tool, reason, text: "", messages: [] });

/**
 * The business side of the calls of one agent. The platform has the audio and the model; here every action passes
 * through the engine, a yes is looked for in the transcript, and what is written down is what really ran.
 */
export class VoiceGateway {
  readonly #deps: VoiceGatewayDeps;
  readonly #options: GatewayOptions;
  /** One thing at a time in each call: a "yes" cannot run before its question. */
  readonly #lines = new Map<string, Promise<unknown>>();
  readonly #running = new Map<string, Promise<CallRequest>>();

  constructor(deps: VoiceGatewayDeps) {
    this.#deps = deps;
    this.#options = { ...DEFAULTS, ...deps.options };
  }

  /** One webhook of the platform. Throws `AppError` when it is not from it, or when it has to be sent again. */
  async receive(platform: VoicePlatform, request: RawRequest): Promise<unknown> {
    await platform.verify(request);
    const replies: VoiceToolReply[] = [];
    // In order: a platform can put the start of a call and its first request together.
    for (const event of platform.parse(request)) {
      const reply = await this.handle(event);
      if (reply !== undefined) replies.push(reply);
    }
    return replies.length === 0 ? {} : platform.formatToolReply(replies);
  }

  async handle(event: VoiceEvent): Promise<VoiceToolReply | undefined> {
    const { tenantId, store } = this.#deps;
    // The name that was asked for, which can differ from what ran: an emergency, or an answer that was late.
    if (event.type === "tool_requested") return { ...(await this.#answer(event)), tool: event.tool };
    if (event.type === "call_started") {
      const call = await this.#open(event.callId, event.from, event.to, event.at);
      // It arrived after the end: what was written down did not know the number that called.
      if (call.ended !== undefined) await this.#inLine(event.callId, () => this.#writeDown(event.callId));
      else await this.#deps.callStarted?.(call);
      return undefined;
    }
    const { type: _, callId, ...ending } = event;
    if ((await store.get(tenantId, callId)) === null) await this.#open(callId, "", "", event.at);
    await store.end(tenantId, callId, ending, this.#languageOf(ending.transcript));
    await this.#inLine(callId, () => this.#writeDown(callId));
    return undefined;
  }

  /** How a call that ended is written down now. An action can still change it for a moment after the end. */
  async recordOf(callId: string): Promise<{ call: CallRecord; facts: CallFacts } | null> {
    const { tenantId, store } = this.#deps;
    const call = await store.get(tenantId, callId);
    if (call?.ended === undefined) return null;
    const facts = this.#factsOf(call);
    return { call: { ...call, report: facts.report }, facts };
  }

  /** Waits for what is still running. For tests, and to close the process without losing anything. */
  async idle(): Promise<void> {
    while (this.#running.size > 0) await Promise.allSettled(this.#running.values());
    await Promise.allSettled(this.#lines.values());
  }

  #open(callId: string, from: string, to: string, startedAt: string): Promise<CallRecord> {
    const { tenantId, blueprint, store } = this.#deps;
    return store.open(tenantId, { callId, agentId: blueprint.id, from, to, startedAt, language: blueprint.languages[0] ?? "en" });
  }

  #languageOf(transcript: readonly TranscriptTurn[] = []): Language {
    const { languages } = this.#deps.blueprint;
    const first = languages[0] ?? "en";
    const spoken = transcript.reduce<Language>((language, { speaker, text }) => (speaker === "caller" ? detectLanguage(text, language) : language), first);
    return languages.includes(spoken) ? spoken : first;
  }

  // -------------------------------------------------------------- answering in time

  async #answer(event: ToolRequested): Promise<VoiceToolReply> {
    const { tenantId, store, clock } = this.#deps;
    const { callId, toolCallId, tool, input, transcript } = event;
    const known = (await store.get(tenantId, callId)) ?? (await this.#open(callId, "", "", clock.now().toISOString()));
    const turn = transcript?.length ?? Math.max(0, ...known.requests.map((request) => request.turn));
    const { created, call } = await store.begin(tenantId, callId, { toolCallId, tool, input, at: clock.now().toISOString(), turn });
    const language = this.#languageOf(transcript ?? call.ended?.transcript);
    const request = call.requests.find((one) => one.toolCallId === toolCallId);
    if (request !== undefined && hasResult(request)) return this.#reply(request, language, known.to);

    const key = `${callId} ${toolCallId}`;
    let work = this.#running.get(key);
    if (work === undefined) {
      work = (created || request === undefined ? this.#start(event) : this.#ofAnotherProcess(event, request)).finally(() => this.#running.delete(key));
      this.#running.set(key, work);
      // Whoever waits for it sees the error; nobody may be waiting any more.
      work.catch((error: unknown) => this.#log(callId).error("A request of a call failed", { tool, error }));
    }

    const done = new AbortController();
    const wait = this.#deps.wait ?? sleep;
    const late = wait(this.#options.answerWithinMs, done.signal).then(() => undefined, () => undefined);
    const finished = await Promise.race([work, late]).finally(() => done.abort());
    if (finished !== undefined && hasResult(finished)) return this.#reply(finished, language, known.to);
    await store.setLate(tenantId, callId, toolCallId, true);
    return { toolCallId, speech: PHRASES[language].wait, data: { status: "still_running", next: "Say that you are still checking. Then ask for exactly the same again, once, to get the result. Do not say that it is done." } };
  }

  #start(event: ToolRequested): Promise<CallRequest> {
    return this.#inLine(event.callId, async () => {
      const { tenantId, store, clock } = this.#deps;
      let report: ActionReport;
      try {
        report = await this.#perform(event);
      } catch (error) {
        // The engine turns what fails in a tool into a result. This is something else, and maybe in the middle.
        this.#log(event.callId).error("An action of a call broke", { tool: event.tool, error });
        report = { status: "handed_off", tool: event.tool, text: "", handoff: { reason: "tool_failed", summary: `Check by hand whether "${event.tool}" was done.` }, messages: [] };
      }
      const call = await store.finish(tenantId, event.callId, event.toolCallId, { report, at: clock.now().toISOString() });
      // It arrived after the end of the call, or ended after it: what was written down is no longer true.
      if (call.ended !== undefined) await this.#writeDown(event.callId).catch((error: unknown) => this.#log(event.callId).error("The record of a call could not be sent", { error }));
      return this.#requestIn(call, event.toolCallId);
    });
  }

  /** The platform tried again and another process has it. When that one died, the ledger of the engine says what was done. */
  async #ofAnotherProcess(event: ToolRequested, request: CallRequest): Promise<CallRequest> {
    const { tenantId, store, clock } = this.#deps;
    const wait = this.#deps.wait ?? sleep;
    const { signal } = new AbortController();
    while (clock.now().getTime() - Date.parse(request.at) < this.#options.abandonedAfterMs) {
      await wait(POLL_MS, signal);
      const now = await store.get(tenantId, event.callId);
      const found = now?.requests.find(({ toolCallId }) => toolCallId === event.toolCallId);
      if (found !== undefined && hasResult(found)) return found;
    }
    return this.#start(event);
  }

  async #inLine<T>(callId: string, work: () => Promise<T>): Promise<T> {
    const before = this.#lines.get(callId) ?? Promise.resolve();
    const mine = before.then(work, work);
    this.#lines.set(callId, mine);
    try {
      return await mine;
    } finally {
      if (this.#lines.get(callId) === mine) this.#lines.delete(callId);
    }
  }

  #requestIn(call: CallRecord, toolCallId: string): CallRequest {
    const found = call.requests.find((one) => one.toolCallId === toolCallId);
    if (found === undefined) throw new AppError("internal", "The request of a call was lost");
    return found;
  }

  #log(callId: string): Logger {
    return this.#deps.logger.child("voice", { tenantId: this.#deps.tenantId, callId });
  }

  // -------------------------------------------------------------- deciding

  async #perform(event: ToolRequested): Promise<ActionReport> {
    const { tenantId, store, clock, runner, blueprint, messageTools } = this.#deps;
    const { callId, toolCallId, tool, input } = event;
    const call = await store.get(tenantId, callId);
    if (call === null) throw new AppError("not_found", "The call was deleted");
    if (call.ended !== undefined && clock.now().getTime() - Date.parse(call.ended.at) > this.#options.afterCallMs) return nothingDone(tool, "The call ended. Nothing was done.");

    const before = call.requests.filter((request): request is Finished => request.toolCallId !== toolCallId && hasResult(request));
    const late = before.find((request) => request.isLate && sameInput(request, event));
    if (late !== undefined) {
      await store.setLate(tenantId, callId, late.toolCallId, false);
      // Its messages are already in the history.
      return { ...late.result.report, messages: [] };
    }
    if (call.requests.length > this.#options.maxRequests) return { ...nothingDone(tool, "Too many requests in one call."), status: "limit_reached" };

    const turns = event.transcript ?? call.ended?.transcript;
    const read = before.filter(({ result }) => result.report.messages.length > 0);
    const said = callerWords((turns ?? []).slice(Math.max(0, ...read.map(({ turn }) => turn))));
    if (isEmergency(said)) {
      return { status: "handed_off", tool: EMERGENCY, input: { said: said.slice(0, 300) }, text: "", handoff: { reason: "sensitive_topic", summary: said.slice(0, 300) }, messages: [{ role: "user", parts: [{ type: "text", text: said }] }] };
    }

    // Asked again after hearing that nobody is there, "a person" would send them in circles.
    const wasHandedOff = before.some(({ result }) => result.report.status === "handed_off");
    const words = wasHandedOff && messageTools.includes(tool) ? "" : said;
    const act = async (heard: string): Promise<ActionReport> => {
      const report = await runner.act({ runId: `call:${callId}:${toolCallId}`, conversationId: call.conversationId, blueprint, language: this.#languageOf(turns), history: before.flatMap(({ result }): ModelMessage[] => result.report.messages), said: heard, call: { name: tool, input: input ?? {} } });
      return report.status === "handed_off" && this.#deps.onDuty?.alsoFor?.(callerWords(turns ?? [])) === true ? { ...report, data: URGENT } : report;
    };

    // The one that the engine asked. When it is read again, the question is the same one.
    const asked = before.findLast(({ result: { report } }) => report.status === "needs_yes" && report.messages.length > 0);
    const isAnswered = asked === undefined || before.slice(before.indexOf(asked) + 1).some(({ result: { report } }) => report.messages.length > 0 && report.tool !== EMERGENCY);
    if (isAnswered || (tool !== CONFIRM && !sameInput(asked, event))) return act(words);
    if (turns === undefined) return nothingDone(tool, "This call comes without its transcript, so nobody can check that the caller said yes. Nothing was done. Offer to take a message.");
    const answer = answerTo(forSpeech(asked.result.report.text, this.#languageOf(turns)), turns, asked.turn);
    if (answer === undefined) return { ...asked.result.report, reason: NOT_HEARD, messages: [] };
    if (answer === "") return nothingDone(tool, "They have not answered yet. Nothing was done. Wait for their answer.");
    return act(answer);
  }

  // -------------------------------------------------------------- saying

  #reply({ toolCallId, result: { report } }: Finished, language: Language, to: string): VoiceToolReply {
    const phrases = PHRASES[language];
    const { desk, clock, tools } = this.#deps;
    // Nobody can be passed from WhatsApp to a phone: a message is taken, and the team calls.
    const canPass = to !== BY_WHATSAPP;
    const onDuty = canPass ? this.#deps.onDuty : undefined;
    const reply = (speech: string, data: unknown, rest: Partial<VoiceToolReply> = {}): VoiceToolReply => ({ toolCallId, speech: speech.trim(), data, ...rest });
    const text = report.text === "" ? "" : `${forSpeech(report.text, language)} `;
    const voice = tools[report.tool];
    const emergency = (): VoiceToolReply =>
      reply(onDuty === undefined ? phrases.emergency : `${phrases.emergency} ${phrases.emergencyTransfer}`, { status: "emergency", next: "Say only this. Do not try to solve it." }, onDuty === undefined ? {} : { transferTo: onDuty.phone });

    if (report.tool === EMERGENCY) return emergency();
    switch (report.status) {
      case "done": {
        const then = voice?.then?.(report.data);
        if (then === "emergency") return emergency();
        return reply(`${text}${voice?.say(report.data, language) ?? ""}`, { status: "done", result: report.data }, then === "hang_up" ? { endCall: true } : {});
      }
      case "needs_yes": {
        const isAgain = report.reason === NOT_HEARD;
        return reply(`${isAgain ? `${phrases.readAgain} ` : ""}${text}`, { status: "waiting_for_their_yes", next: `Read this whole question, exactly, and wait for their answer. Nothing is done yet. When they say yes, use ${CONFIRM}.`, ...(isAgain ? { reason: report.reason } : {}) });
      }
      case "needs_staff":
        return reply(phrases.staff, { status: "waiting_for_the_team" });
      case "handed_off":
      case "limit_reached": {
        const isUrgent = onDuty !== undefined && (report.data as Partial<typeof URGENT> | undefined)?.isUrgent === true;
        const answers = canPass && desk.isOpen(clock.now()) ? desk.phone : isUrgent ? onDuty.phone : undefined;
        const start = report.status === "limit_reached" ? `${phrases.tooMuch} ` : "";
        return answers !== undefined
          ? reply(`${start}${phrases.passing}`, { status: "passing_to_a_person" }, { transferTo: answers })
          : reply(`${start}${phrases.closed}`, { status: "nobody_is_there", next: "Take a message: what they need, their name and a phone." });
      }
      case "not_done":
        return reply(turnsBack(report.reason) ? "" : phrases.problem, { status: "not_done", reason: report.reason });
    }
  }

  // -------------------------------------------------------------- writing down

  #factsOf(call: CallRecord): CallFacts {
    const { tools, blueprint, guards, teamLanguage = "en" } = this.#deps;
    return factsOf(call, { tools, blueprint, guards, teamLanguage });
  }

  /** Can be repeated: the same call always gives the same record, the same lead and the same note. */
  async #writeDown(callId: string): Promise<void> {
    const { tenantId, store, crm, source = "ai-agent:voice", teamLanguage = "en", afterCall } = this.#deps;
    const call = await store.get(tenantId, callId);
    if (call?.ended === undefined) return;
    const facts = this.#factsOf(call);
    const { report } = facts;
    await store.saveReport(tenantId, callId, report);
    // Before the CRM: that it does not answer is no reason to leave the team without knowing of the call.
    await afterCall?.({ ...call, report }, facts);

    let leadId = call.leadId ?? facts.leadId;
    if (leadId === undefined) {
      const lead = leadOf(call, facts, source);
      if (lead === undefined) return;
      leadId = (await retry(() => crm.createLead(tenantId, lead, `call:${callId}`))).externalId;
    }
    if (call.leadId === undefined) await store.setLead(tenantId, callId, leadId);
    const body = report.warnings.length === 0 ? report.summary : `${report.summary} ${NOTES[teamLanguage].warnings}: ${report.warnings.join("; ")}`;
    // Another summary is another note. The same one, sent twice, is one.
    const key = `call:${callId}:${createHash("sha256").update(body).digest("hex").slice(0, 16)}`;
    const note = { leadId, body };
    await retry(() => crm.addNote(tenantId, note, key));
  }
}

/** For the model to correct itself, without the caller hearing an apology for something that they did not notice. */
const turnsBack = (reason: string | undefined): boolean => reason !== undefined && /^(?:Invalid input|There is no tool|They have not|This was already|Nothing was done:)/.test(reason);
