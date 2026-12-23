import { setTimeout as wait } from "node:timers/promises";
import type { ModelEvent, ModelProvider } from "@ai-agents/contracts";

/** The same model, that writes word by word. */
export function paced(model: ModelProvider, wordMs: number): ModelProvider {
  return {
    name: model.name,
    async *stream(request, signal): AsyncGenerator<ModelEvent> {
      for await (const event of model.stream(request, signal)) {
        if (event.type !== "text") {
          yield event;
          continue;
        }
        for (const delta of event.delta.match(/\s*\S+\s*$|\s*\S+/g) ?? [event.delta]) {
          await wait(wordMs, undefined, { signal });
          yield { type: "text", delta };
        }
      }
    },
  };
}
