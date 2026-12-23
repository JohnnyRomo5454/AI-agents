import type { ActionInput, ActionReport, ActionRunner, AgentBlueprint, ModelTool } from "@ai-agents/contracts";
import { confirmDefinition, requestHumanDefinition, Run } from "./run.ts";
import type { AgentRun, DecisionInput, EngineDeps, MessageInput } from "./types.ts";

/** Knows nothing about providers, channels or SQL: it receives all of them. Keeps no state between runs. */
export class AgentEngine implements ActionRunner {
  readonly #deps: EngineDeps;

  constructor(deps: EngineDeps) {
    this.#deps = deps;
  }

  /** Answers a message of the customer, which may also be the "yes" to something that was waiting. */
  run(input: MessageInput): AgentRun {
    return new Run(this.#deps, input);
  }

  /** Goes on after somebody of the business approved or rejected something. */
  decide(input: DecisionInput): AgentRun {
    return new Run(this.#deps, input);
  }

  async act(input: ActionInput): Promise<ActionReport> {
    const run = new Run(this.#deps, input);
    for await (const event of run) void event;
    return run.report();
  }

  actionsOf(blueprint: Pick<AgentBlueprint, "id" | "tools">): ModelTool[] {
    const tools = [...this.#deps.tools.forAgent(blueprint).values()];
    const asks = tools.some(({ tool }) => tool.approval === "customer");
    return [...tools.map(({ definition }) => definition), ...(asks ? [confirmDefinition] : []), requestHumanDefinition];
  }
}
