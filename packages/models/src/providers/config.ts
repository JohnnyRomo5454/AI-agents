import { readFileSync } from "node:fs";
import { modelPricesSchema, type ModelPrices } from "@ai-agents/core";
import { z } from "zod";

const claudeTier = z.strictObject({
  model: z.string().min(1),
  effort: z.enum(["low", "medium", "high", "xhigh", "max"]).exactOptional(),
  thinking: z.enum(["adaptive", "disabled"]).exactOptional(),
  serverFallback: z.boolean().exactOptional(),
});
const openaiTier = z.strictObject({ model: z.string().min(1), effort: z.enum(["none", "minimal", "low", "medium", "high", "xhigh", "max"]).exactOptional() });
const geminiTier = z.strictObject({ model: z.string().min(1), thinkingLevel: z.enum(["minimal", "low", "medium", "high"]).exactOptional() });
const embeddings = z.strictObject({ model: z.string().min(1), dimensions: z.int().positive() });

const modelsSchema = z.strictObject({
  claude: z.strictObject({ smart: claudeTier, fast: claudeTier }),
  openai: z.strictObject({ smart: openaiTier, fast: openaiTier, embeddings }),
  gemini: z.strictObject({ smart: geminiTier, fast: geminiTier, embeddings }),
});

export type ClaudeTier = z.infer<typeof claudeTier>;
export type OpenAiTier = z.infer<typeof openaiTier>;
export type GeminiTier = z.infer<typeof geminiTier>;
export type EmbeddingChoice = z.infer<typeof embeddings>;
export type Provider = keyof z.infer<typeof modelsSchema>;
export interface Tiers<Choice> {
  smart: Choice;
  fast: Choice;
}

const read = (file: string): unknown => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")) as unknown;

let models: z.infer<typeof modelsSchema> | undefined;
const defaults = (): z.infer<typeof modelsSchema> => (models ??= modelsSchema.parse(read("../../models.json")));

/** The models of each tier, as `models.json` says. An adapter takes others through its `tiers` option. */
export function defaultTiers<Name extends Provider>(provider: Name): Pick<z.infer<typeof modelsSchema>[Name], "smart" | "fast"> {
  const { smart, fast } = defaults()[provider];
  return { smart, fast };
}

export const defaultEmbeddings = (provider: "openai" | "gemini"): EmbeddingChoice => defaults()[provider].embeddings;

/** Prices of every model that `models.json` or a server fallback can answer with, from `prices.json`. */
export const providerPrices = (): ModelPrices =>
  modelPricesSchema.parse((read("../../prices.json") as { prices: unknown }).prices);
