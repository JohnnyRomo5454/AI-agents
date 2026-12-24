/**
 * One small call for each thing that the adapters promise, against the real provider, with a limit of money.
 * It is for a person who has a key: the tests and the CI never run it.
 */
import type { EmbeddingProvider, ModelEvent, ModelProvider, ModelRequest } from "@ai-agents/contracts";
import { costUsd, priceOf, toAppError, type ModelPrices } from "@ai-agents/core";

export interface SmokeOptions {
  model: ModelProvider;
  /** Model names of each tier, to know the most that a call can cost before making it. */
  tiers: Readonly<Record<ModelRequest["tier"], string>>;
  embeddings?: EmbeddingProvider;
  prices: ModelPrices;
  capUsd: number;
  print: (line: string) => void;
}

export interface SmokeResult {
  passed: string[];
  failed: string[];
  /** Not run, because it could have passed the limit. */
  skipped: string[];
  spentUsd: number;
}

/** A square of one pixel. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

/** The smallest PDF that says something, with its table of positions. */
function pdf(text: string): string {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length + 40} >>\nstream\nBT /F1 18 Tf 20 100 Td (${text}) Tj ET\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let file = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const table = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  const start = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(file, "latin1").toString("base64");
}

const MAX_OUTPUT = 300;
/** More than any of these requests has. */
const INPUT_TOKENS = 4000;

const ask = (text: string, extra: Partial<ModelRequest> = {}): ModelRequest => ({
  system: "You are the AI assistant of Bright Home, an invented cleaning company. Answer in a few words.",
  messages: [{ role: "user", parts: [{ type: "text", text }] }],
  maxOutputTokens: MAX_OUTPUT,
  tier: "fast",
  ...extra,
});

interface Answer {
  text: string;
  calls: number;
  done: Extract<ModelEvent, { type: "done" }> | undefined;
}

const steps: readonly { name: string; request: ModelRequest; good: (answer: Answer) => boolean }[] = [
  { name: "text", request: ask("Say hello."), good: ({ text }) => text.trim() !== "" },
  { name: "text with the smart tier", request: ask("Say hello.", { tier: "smart" }), good: ({ text }) => text.trim() !== "" },
  {
    name: "tools",
    request: ask("Which times are free on Tuesday? Use the tool.", {
      tools: [{ name: "find_slots", description: "Finds free slots on a day.", inputSchema: { type: "object", properties: { day: { type: "string" } }, required: ["day"], additionalProperties: false } }],
    }),
    good: ({ calls }) => calls > 0,
  },
  {
    name: "output with a schema",
    request: ask("The visit is on Tuesday. Give the day.", {
      outputSchema: { name: "visit", schema: { type: "object", properties: { day: { type: "string" } }, required: ["day"], additionalProperties: false } },
    }),
    good: ({ text }) => text.includes('"day"'),
  },
  {
    name: "an image",
    request: ask("", { messages: [{ role: "user", parts: [{ type: "text", text: "What colour is this?" }, { type: "file", mediaType: "image/png", base64: PNG }] }] }),
    good: ({ text }) => text.trim() !== "",
  },
  {
    name: "a PDF",
    request: ask("", { messages: [{ role: "user", parts: [{ type: "text", text: "Which number is written?" }, { type: "file", mediaType: "application/pdf", base64: pdf("Order 4471") }] }] }),
    good: ({ text }) => text.includes("4471"),
  },
];

export async function smoke({ model, tiers, embeddings, prices, capUsd, print }: SmokeOptions): Promise<SmokeResult> {
  const result: SmokeResult = { passed: [], failed: [], skipped: [], spentUsd: 0 };
  const fits = (name: string, most: number): boolean => {
    if (result.spentUsd + most <= capUsd) return true;
    result.skipped.push(name);
    print(`- ${name}: not run, it could pass the limit of $${capUsd}`);
    return false;
  };
  const note = (name: string, ok: boolean, detail: string): void => {
    (ok ? result.passed : result.failed).push(name);
    print(`${ok ? "✓" : "✗"} ${name}: ${detail}`);
  };

  for (const { name, request, good } of steps) {
    const most = costUsd({ inputTokens: INPUT_TOKENS, outputTokens: request.maxOutputTokens, cachedInputTokens: 0 }, priceOf(prices, tiers[request.tier]));
    if (!fits(name, most)) continue;
    const answer: Answer = { text: "", calls: 0, done: undefined };
    try {
      for await (const event of model.stream(request, AbortSignal.timeout(60_000))) {
        if (event.type === "text") answer.text += event.delta;
        else if (event.type === "tool_call") answer.calls++;
        else answer.done = event;
      }
      const { done } = answer;
      if (done === undefined) throw new Error("No `done`");
      const price = priceOf(prices, Object.hasOwn(prices, done.model) ? done.model : tiers[request.tier]);
      const cost = costUsd(done.usage, price);
      result.spentUsd += cost;
      note(name, good(answer), `${done.model}, ${done.reason}, ${done.usage.inputTokens} in, ${done.usage.outputTokens} out, $${cost.toFixed(6)}`);
    } catch (error) {
      // What could have been charged counts against the limit.
      result.spentUsd += most;
      note(name, false, toAppError(error).message);
    }
  }

  if (embeddings !== undefined && fits("embeddings", costUsd({ inputTokens: 100, outputTokens: 0, cachedInputTokens: 0 }, priceOf(prices, embeddings.model)))) {
    try {
      const { vectors, inputTokens } = await embeddings.embed(["When do you open?", "Opening hours"], "document");
      result.spentUsd += costUsd({ inputTokens, outputTokens: 0, cachedInputTokens: 0 }, priceOf(prices, embeddings.model));
      note("embeddings", vectors.length === 2, `${embeddings.model}, ${embeddings.dimensions} numbers each, ${inputTokens} tokens`);
    } catch (error) {
      note("embeddings", false, toAppError(error).message);
    }
  }

  print(`${result.passed.length} passed, ${result.failed.length} failed, ${result.skipped.length} not run. Spent about $${result.spentUsd.toFixed(4)} of $${capUsd}.`);
  return result;
}
