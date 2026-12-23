import { Run } from "./run.ts";
import type { AgentRun, DecisionInput, EngineDeps, MessageInput } from "./types.ts";

/** Knows nothing about providers, channels or SQL: it receives all of them. Keeps no state between runs. */
export class AgentEngine {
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
}
