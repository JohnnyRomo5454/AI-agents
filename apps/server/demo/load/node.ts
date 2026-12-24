/*
 * One process of the load test: the real server or the real worker, with the fake model made as slow as a real one.
 * Nothing else changes. `run.ts` starts as many as it needs.
 */
import type { ModelEvent, ModelProvider, ModelRequest } from "@ai-agents/contracts";
import { seededRandom, sleep } from "@ai-agents/core";
import { brightHome, readConfig, start } from "../../src/index.ts";

/** How long a real model takes to begin an answer: half of the calls under the median, a few of them far above. */
const MEDIAN_MS = Number(process.env.LOAD_MODEL_MS ?? 900);
const SPREAD = 0.4;

const random = seededRandom(process.pid);
const delayMs = (): number => {
  // A normal number out of two uniform ones: with its exponential, the long tail that real models have.
  const normal = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  return Math.round(MEDIAN_MS * Math.exp(SPREAD * normal));
};

const slow = (model: ModelProvider): ModelProvider => ({
  name: model.name,
  async *stream(request: ModelRequest, signal: AbortSignal): AsyncGenerator<ModelEvent> {
    await sleep(delayMs(), signal);
    yield* model.stream(request, signal);
  },
});

const running = await start(readConfig(), { business: { ...brightHome, model: () => slow(brightHome.model()) } });
process.send?.({ url: running.url ?? running.healthUrl });
process.once("SIGTERM", () => void running.stop().then(() => process.exit(0)));
