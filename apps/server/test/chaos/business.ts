/*
 * The demo business of the failure tests: its calendar is outside the program, in a file that only grows, so a
 * booking that is made twice is seen twice.
 */
import { appendFileSync, readFileSync } from "node:fs";
import type { ModelEvent, ModelProvider, ModelRequest, Tool } from "@ai-agents/contracts";
import { sleep } from "@ai-agents/core";
import { demoTools, exampleBusiness } from "../../demo/example.ts";
import type { DemoBusiness } from "../../src/index.ts";

export interface Faults {
  /** The file of the calendar. */
  calendar: string;
  /** How long the model takes. */
  modelMs?: number;
  /** Where the program stops for ever, after saying that it got there. Without it, it says when the model is asked. */
  hang?: "model" | "after-booking";
  reached?: (where: string) => void;
}

export const bookings = (calendar: string): string[] => readFileSync(calendar, "utf8").split("\n").filter(Boolean);

export function chaosBusiness({ calendar, modelMs = 0, hang, reached = () => undefined }: Faults): DemoBusiness {
  const stopHere = async (where: string): Promise<never> => {
    reached(where);
    return new Promise<never>(() => undefined);
  };
  const outside = (tool: Tool): Tool =>
    tool.name !== "book_visit"
      ? tool
      : {
          ...tool,
          run: async (input, context) => {
            const result = await tool.run(input, context);
            appendFileSync(calendar, `${(input as { time: string }).time}\n`);
            if (hang === "after-booking") await stopHere(hang);
            return result;
          },
        };
  const slow = (model: ModelProvider): ModelProvider => ({
    name: model.name,
    async *stream(request: ModelRequest, signal: AbortSignal): AsyncGenerator<ModelEvent> {
      if (hang === "model") await stopHere(hang);
      if (hang === undefined) reached("model");
      await sleep(modelMs, signal);
      yield* model.stream(request, signal);
    },
  });
  const example = exampleBusiness();
  return { ...example, tools: () => demoTools().map(outside), model: () => slow(example.model()) };
}
