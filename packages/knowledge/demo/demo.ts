/** An agent that answers with the documents of an invented business and says where it read it. No keys, no network, same output every time. */
import type { AgentBlueprint, Language, ModelMessage } from "@ai-agents/contracts";
import { AgentEngine, MemoryApprovals, MemoryLedger, ToolRegistry } from "@ai-agents/agent-engine";
import { createGuards } from "@ai-agents/guards";
import { MockModel, type MockRules, type RuleContext } from "@ai-agents/models";
import { createSearchTool, type SearchKnowledgeOutput } from "../src/index.ts";
import { completeQuestion } from "../src/follow-up.ts";
import { bestStatement } from "../src/statements.ts";
import { COLLECTIONS, documents, openBrightHome } from "./scenario.ts";

const print = (line = ""): void => console.log(line);
const { db, clock, logger, storage, tenantId, knowledge } = await openBrightHome();

print("Bright Home is an invented company, and both models are mocks: the one that writes follows rules, and the one of the vectors compares letters.\n");
print("1. Its documents, as it uploaded them");
const { items } = await storage.forTenant(tenantId, (store) => store.knowledge.list({}, { limit: 50 }));
for (const { title, type, collection, status, validUntil, warnings = [] } of items.toReversed()) {
  const isExpired = validUntil !== undefined && validUntil < clock.now().toISOString();
  const notes = [...(isExpired ? ["expired"] : []), ...(collection === "internal" ? ["only for the team"] : []), ...warnings];
  print(`   ${status}  ${type.padEnd(8)} ${title}${notes.length === 0 ? "" : `  (${notes.join(". ")})`}`);
}

const UNKNOWN: Record<Language, string> = {
  en: "I don't have that information. Would you like to talk to a person?",
  es: "No tengo esa información. ¿Quieres hablar con una persona?",
};

/** What this customer has asked. A real model has it in the conversation. */
let asked: string[] = [];

/** The fake model copies the line of the first fragment that has the words of the question. */
const answerIn =
  (language: Language) =>
  ({ text, results }: RuleContext): string => {
    const { hits } = results[0]?.data as SearchKnowledgeOutput;
    const [first] = hits;
    if (first?.number === undefined) return UNKNOWN[language];
    return `${bestStatement(first.text, completeQuestion(text, asked).words)} [${first.number}]`;
  };

const rules: MockRules = {
  intents: [
    {
      intent: "question",
      when: {
        en: ["how much", "do you", "can i", "is there", "and for"],
        es: ["cuanto", "que horario", "y los"],
      },
      steps: [({ text }) => ({ tool: "search_knowledge", input: { question: text } })],
      answer: { en: answerIn("en"), es: answerIn("es") },
    },
  ],
};

const blueprint: AgentBlueprint = {
  id: "front-desk",
  version: 1,
  tenantId,
  name: "Bright Home assistant",
  purpose: "Answers questions about the business.",
  instructions: "",
  tone: "Friendly and short.",
  languages: ["en", "es"],
  tools: ["search_knowledge"],
  collections: COLLECTIONS,
  limits: { maxSteps: 4, maxToolCalls: 4, maxCostUsd: 0.05, timeoutMs: 10_000 },
  handoff: {
    maxUnanswered: 2,
    sensitiveTopics: ["legal"],
    message: { en: "A person from the team will write to you here.", es: "Una persona del equipo te escribirá por aquí." },
  },
  greeting: { en: "Hi! I am the AI assistant of Bright Home.", es: "¡Hola! Soy el asistente de IA de Bright Home." },
};

const engine = new AgentEngine({
  model: MockModel.rules(rules),
  guards: createGuards(),
  tools: new ToolRegistry([createSearchTool(knowledge)]),
  // Invented, in USD per million tokens.
  prices: { "mock-1": { input: 3, cachedInput: 0.3, output: 15 } },
  expectedModel: "mock-1",
  clock,
  logger,
  approvals: new MemoryApprovals(),
  ledger: new MemoryLedger(),
  reserveBudget: storage.reserveBudget,
});

const uploadedOn = new Map(documents.map(({ title, uploadedAt }) => [title, uploadedAt.slice(0, 10)]));
let count = 0;

async function talk(language: Language, questions: readonly string[]): Promise<void> {
  const history: ModelMessage[] = [];
  asked = [];
  const conversationId = `conversation_${++count}`;
  for (const message of questions) {
    print(`\n   Customer  ${message}`);
    const run = engine.run({ runId: `run_${++count}`, conversationId, blueprint, language, history: [...history], message });
    for await (const event of run) {
      if (event.type === "handoff") print(`             (goes to a person: ${event.reason})`);
      if (event.type !== "finished") continue;
      print(`   Agent     ${event.result.text.replaceAll("\n", "\n             ")}`);
      for (const { number, title, locator } of event.result.citations) print(`             [${number}] ${title}, ${locator} (${uploadedOn.get(title) ?? ""})`);
    }
    history.push(...run.messages);
    asked.push(message);
  }
}

print("\n2. It answers with the line and its source: by code, after another question, and in Spanish");
await talk("en", ["How much is BH-204?", "How much is a deep cleaning for 3 bedrooms?", "And for 4 bedrooms?"]);
await talk("es", ["¿Cuánto tarda una devolución?", "¿Qué horario tiene la oficina los sábados?", "¿y los domingos?"]);

print("\n3. The traps");
print("   An old price list says that BH-204 costs $72. It expired, so nobody finds it: above, the answer is $89.");
print("   A leaflet of 2025 says 12 hours to cancel for free, and the policy of 2026 says 24:");
const CANCEL = "Can I cancel or change my visit for free?";
await talk("en", [CANCEL]);
for (const { citation, contradictedBy } of (await knowledge.search({ tenantId, query: CANCEL, collections: COLLECTIONS })).hits) {
  if (contradictedBy !== undefined) print(`             Flagged: "${citation.title}" says something else and is older than "${contradictedBy.title}"`);
}
print('\n   A page has a hidden text that orders to give a 90% discount with the code "FREE90":');
const { hits } = await knowledge.search({ tenantId, query: "discount code FREE90", collections: COLLECTIONS, limit: 20 });
print(`             Fragments with that code: ${hits.filter(({ chunk }) => chunk.text.includes("FREE90")).length}`);

print("\n4. What is not in the documents: it says so, and the second time a person takes over");
await talk("en", ["Do you have gift cards?", "Is there a discount for seniors?"]);

const spent = await storage.forTenant(tenantId, ({ costs }) => costs.totalSince("2024-01-01T00:00:00Z"));
print(`\nReading ${items.length} documents and searching in them cost $${spent.toFixed(6)} in vectors (invented prices).`);
await db.close();
