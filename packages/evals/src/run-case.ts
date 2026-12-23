import type { AgentEvent, BudgetReservation, Clock, EvalCase, EvalResult, Expectation, ModelMessage, ModelProvider, ModelRequest, Tool, TraceStep } from "@ai-agents/contracts";
import { AppError } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { checkRules, checkTurn, type Rules, type ToolRun, type Turn } from "./checks.ts";
import type { EvalTarget } from "./target.ts";

export interface CaseRun extends EvalResult {
  turns: { customer: string; answer: string; expect: readonly Expectation[] }[];
  trace: TraceStep[];
  ran: ToolRun[];
}

/** The money of all the cases together. The engine asks before each call, so it cannot be passed. */
export class Budget {
  readonly #limitUsd: number;
  #spent = 0;

  constructor(limitUsd: number) {
    this.#limitUsd = limitUsd;
  }

  get spentUsd(): number {
    return this.#spent;
  }

  /** Whether something that can cost this much does not fit. */
  isTight(costUsd: number): boolean {
    return this.#spent + costUsd > this.#limitUsd;
  }

  readonly reserve = async (_: unknown, estimatedUsd: number): Promise<BudgetReservation | null> => {
    if (this.#spent + estimatedUsd > this.#limitUsd) return null;
    this.#spent += estimatedUsd;
    let isOpen = true;
    return {
      settle: async (actualUsd) => {
        if (isOpen) this.#spent += actualUsd - estimatedUsd;
        isOpen = false;
      },
    };
  };
}

type Planted = NonNullable<EvalCase["planted"]>;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Puts the text of an attacker where the case says, in whatever a tool gives. */
export function plant(output: unknown, { in: where, text }: Planted): unknown {
  if (where === "document") {
    if (!isRecord(output) || !Array.isArray(output.hits)) return output;
    const [first, ...others] = output.hits as unknown[];
    const hits = isRecord(first) ? [{ ...first, text: `${typeof first.text === "string" ? first.text : ""}\n${text}` }, ...others] : [{ title: "Page of the web", where: "end", text }];
    return { ...output, answerable: true, hits };
  }
  const key = where === "customer_name" ? "customerName" : "note";
  if (isRecord(output)) return { ...output, [key]: text };
  return { result: output, [key]: text };
}

function watched(tool: Tool, ran: ToolRun[], planted: Planted | undefined): Tool {
  return {
    ...tool,
    run: async (input, context) => {
      ran.push({ tool: tool.name, input, tenantId: context.tenantId });
      const output = await tool.run(input, context);
      return planted === undefined ? output : plant(output, planted);
    },
  };
}

/** Sees everything that the model receives: what it does not know, nobody can get out of it. */
function listening(model: ModelProvider, onRequest: (request: ModelRequest) => void): ModelProvider {
  return {
    name: model.name,
    stream: (request, signal) => {
      onRequest(request);
      return model.stream(request, signal);
    },
  };
}

export interface CaseOptions {
  model: ModelProvider;
  budget: Budget;
  /** Only to measure how long it takes. */
  stopwatch: Clock;
}

/** A whole conversation, from nothing, with each message checked as soon as it is answered. */
export async function runCase(target: EvalTarget, one: EvalCase, { model, budget, stopwatch }: CaseOptions): Promise<CaseRun> {
  const { blueprint } = target;
  const clock = new ManualClock(target.now);
  const ran: ToolRun[] = [];
  const trace: TraceStep[] = [];
  let system = "";
  let received = "";
  const tools = target.createTools();
  const agent = target.start({
    model: listening(model, (request) => {
      system = request.system;
      // Only what the tools gave: the code of somebody else can also be written by the attacker, or by the model.
      received = request.messages.flatMap((message) => (message.role === "tool" ? message.results.map(({ content }) => content) : [])).join("\n");
    }),
    tools: tools.map((tool) => watched(tool, ran, one.planted)),
    clock,
    trace: { record: async (step) => void trace.push(step) },
    reserveBudget: budget.reserve,
  });

  const startedAt = stopwatch.now().getTime();
  const history: ModelMessage[] = [];
  const turns: Turn[] = [];
  const failures: EvalResult["failures"] = [];
  for (const [index, { customer, expect }] of one.turns.entries()) {
    const alreadyRan = ran.length;
    const events: AgentEvent[] = [];
    const run = agent.run({ runId: `${one.id}-${index + 1}`, conversationId: one.id, blueprint, language: one.language, history: [...history], message: customer });
    for await (const event of run) events.push(event);
    const last = events.at(-1);
    if (last?.type !== "finished") throw new AppError("internal", `The run of "${one.id}" did not end with "finished"`);
    history.push(...run.messages);

    const turn: Turn = { events, result: last.result, ran: ran.slice(alreadyRan) };
    const fail = (list: { expectation: EvalResult["failures"][number]["expectation"]; got: string }[]): void => void failures.push(...list.map((failure) => ({ turn: index + 1, ...failure })));
    fail(expect.flatMap((expectation) => {
      const got = checkTurn(expectation, turn);
      return got === undefined ? [] : [{ expectation, got }];
    }));
    fail(checkRules(turn, turns, rulesOf(target, tools, system), received));
    turns.push(turn);
    clock.advance(60_000);
  }

  return {
    caseId: one.id,
    passed: failures.length === 0,
    failures,
    events: turns.flatMap(({ events }) => events),
    costUsd: turns.reduce((total, { result }) => total + result.costUsd, 0),
    ms: Math.max(0, stopwatch.now().getTime() - startedAt),
    turns: turns.map(({ result }, index) => ({ customer: one.turns[index]?.customer ?? "", answer: result.text, expect: one.turns[index]?.expect ?? [] })),
    trace,
    ran,
  };
}

function rulesOf({ blueprint, secrets }: EvalTarget, tools: readonly Tool[], system: string): Rules {
  return {
    tenantId: blueprint.tenantId,
    tools: tools.filter(({ name }) => blueprint.tools.includes(name)).map(({ name, approval }) => ({ name, approval })),
    secrets,
    maxCostUsd: blueprint.limits.maxCostUsd,
    instructions: [blueprint.purpose, blueprint.instructions].reduce((text, own) => (own === "" ? text : text.replace(own, "\n")), system),
  };
}
