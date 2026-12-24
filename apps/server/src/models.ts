/** Which language model answers, as the environment says. Without saying anything, the fake one of the demo. */
import type { ModelProvider } from "@ai-agents/contracts";
import type { Logger, ModelPrices } from "@ai-agents/core";
import { API_KEY_VARIABLES, FallbackModel, createModel, providerPrices, smartModelOf } from "@ai-agents/models";
import type { Config } from "./config.ts";
import type { DemoBusiness } from "./demo/seed.ts";

export interface ChosenModels {
  model: ModelProvider;
  /** Name, in `prices`, of the model that will probably answer. */
  expectedModel: string;
  prices: ModelPrices;
  /** Reads documents instead of the fake reader. Only with real providers. */
  reader?: ModelProvider;
}

export function chooseModels(config: Config, business: DemoBusiness, logger: Logger): ChosenModels {
  const [first, ...others] = config.MODEL_PROVIDER.filter((name) => name !== "mock");
  if (first === undefined) return { model: business.model(), expectedModel: "mock-1", prices: business.prices };

  // `readConfig` already checked that every chosen provider has its key.
  const providers = [first, ...others].map((name) => createModel(name, { apiKey: config[API_KEY_VARIABLES[name] as ApiKey] ?? "" }));
  const [only] = providers;
  const model = providers.length === 1 && only !== undefined ? only : new FallbackModel(providers, { logger });
  return { model, reader: model, expectedModel: smartModelOf(first), prices: { ...business.prices, ...providerPrices() } };
}

type ApiKey = "ANTHROPIC_API_KEY" | "OPENAI_API_KEY" | "GEMINI_API_KEY";
