import type { AgentBlueprint, AnswerEvidence, Citation, TenantId } from "@ai-agents/contracts";
import { createGuards } from "../src/index.ts";

export const guards = createGuards();

export const blueprint: AgentBlueprint = {
  id: "support",
  version: 1,
  tenantId: "bright-home" as TenantId,
  name: "Bright Home assistant",
  purpose: "Answers questions about home cleaning.",
  instructions: "Visits last two hours. The office phone is (512) 555-0100. Never comment on other companies.",
  tone: "Friendly and short.",
  languages: ["en", "es"],
  tools: ["search_knowledge", "book_visit", "refund"],
  collections: ["public"],
  limits: { maxSteps: 6, maxToolCalls: 10, maxCostUsd: 1, timeoutMs: 5000 },
  handoff: { maxUnanswered: 2, sensitiveTopics: ["refund over $500"], message: { en: "A person will write to you here.", es: "Una persona te escribirá por aquí." } },
  greeting: { en: "Hi, I am an AI assistant.", es: "Hola, soy un asistente de IA." },
};

export const PRICES = "Oven cleaning: $38\nFridge cleaning: $30\nDeep cleaning of a two bedroom home: $1,200, about 4 hours\nWe give a 10% discount to neighbors.";

/** What the search tool gives, with its numbers. */
export const search = (...texts: string[]) => ({
  tool: "search_knowledge",
  ok: true,
  content: JSON.stringify({ answerable: true, hits: texts.map((text, index) => ({ number: index + 1, title: "Prices", where: "page 1", text })) }),
});
export const result = (output: unknown, tool = "find_slots") => ({ tool, ok: true, content: JSON.stringify(output) });
export const source = (number: number, quote: string): Citation & { number: number } => ({ number, documentId: "doc_1", title: "Prices", locator: "page 1", quote });

export const evidence = (extra: Partial<AnswerEvidence> = {}): AnswerEvidence => ({
  blueprint,
  system: "",
  results: [search(PRICES)],
  sources: [source(1, "Oven cleaning: $38")],
  customerMessages: [],
  done: [],
  tools: ["search_knowledge", "book_visit", "refund"],
  now: new Date("2026-07-20T10:00:00Z"),
  ...extra,
});

/** The code of the problem, or "ok". */
export const check = (passage: string, extra: Partial<AnswerEvidence> = {}, before = ""): string => guards.openAnswer(evidence(extra)).check(passage, before)?.code ?? "ok";
