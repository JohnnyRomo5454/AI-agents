import type { Clock, EmbeddingProvider, ModelProvider } from "@ai-agents/contracts";
import { ClaudeModel } from "./claude.ts";
import { defaultTiers } from "./config.ts";
import { GeminiModel, geminiEmbeddings } from "./gemini.ts";
import { OpenAiModel, openAiEmbeddings } from "./openai.ts";

export const PROVIDER_NAMES = ["claude", "openai", "gemini"] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

/** Where each provider's key is read from. */
export const API_KEY_VARIABLES: Readonly<Record<ProviderName, string>> = {
  claude: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  gemini: "GEMINI_API_KEY",
};

export interface ProviderOptions {
  apiKey: string;
  fetch?: typeof fetch;
  clock?: Clock;
}

const MODELS: Readonly<Record<ProviderName, (options: ProviderOptions) => ModelProvider>> = {
  claude: (options) => new ClaudeModel(options),
  openai: (options) => new OpenAiModel(options),
  gemini: (options) => new GeminiModel(options),
};

export const createModel = (name: ProviderName, options: ProviderOptions): ModelProvider => MODELS[name](options);

/** The model that answers customers, whose price is the one to expect before a call. */
export const smartModelOf = (name: ProviderName): string => defaultTiers(name).smart.model;

/** Claude has no embedding model of its own: it uses one of these. */
export const createEmbeddings = (name: "openai" | "gemini", options: ProviderOptions): EmbeddingProvider =>
  name === "openai" ? openAiEmbeddings(options) : geminiEmbeddings(options);
