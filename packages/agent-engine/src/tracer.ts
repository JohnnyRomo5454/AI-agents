import type { TraceSink, TraceStep } from "@ai-agents/contracts";
import { redact, toAppError, withTimeout, type Logger } from "@ai-agents/core";

/** How long the end of a run waits for a slow sink. */
const FLUSH_MS = 1000;

/** The shape of a value without what it says: names and addresses are personal data, and no pattern finds them all. */
export function withoutValues(value: unknown): unknown {
  if (typeof value === "string") return `[${value.length} characters]`;
  if (typeof value === "number") return "[number]";
  if (Array.isArray(value)) return value.map(withoutValues);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutValues(item)]));
}

type NewStep = Omit<TraceStep, "tenantId" | "conversationId" | "runId" | "index">;

/** Numbers the steps of one run and sends them out. A broken sink never breaks the run. */
export class Tracer {
  readonly #ids: Pick<TraceStep, "tenantId" | "conversationId" | "runId">;
  readonly #sink: TraceSink | undefined;
  readonly #logger: Logger;
  readonly #showValues: boolean;
  readonly #writing: Promise<void>[] = [];
  #index = 0;

  constructor(options: {
    ids: Pick<TraceStep, "tenantId" | "conversationId" | "runId">;
    sink: TraceSink | undefined;
    logger: Logger;
    showValues: boolean;
  }) {
    this.#ids = options.ids;
    this.#sink = options.sink;
    this.#logger = options.logger;
    this.#showValues = options.showValues;
  }

  /** What a person or the model wrote, for the `detail` of a step. */
  values(value: unknown): unknown {
    return this.#showValues ? value : withoutValues(value);
  }

  record(step: NewStep): void {
    const sink = this.#sink;
    if (sink === undefined) return;
    const detail = redact(step.detail) as Record<string, unknown>;
    const full: TraceStep = { ...this.#ids, index: this.#index++, ...step, detail };
    const write = async (): Promise<void> => {
      try {
        await sink.record(full);
      } catch (cause) {
        this.#logger.warn("Trace step lost", { index: full.index, error: toAppError(cause) });
      }
    };
    this.#writing.push(write());
  }

  async flush(): Promise<void> {
    if (this.#writing.length === 0) return;
    await withTimeout(() => Promise.all(this.#writing), { ms: FLUSH_MS, what: "Trace" }).catch((error: unknown) =>
      this.#logger.warn("Trace still being written", { error }),
    );
  }
}
