import { AppError, type Language, type ModelMessage, type ModelRequest } from "@ai-agents/contracts";
import { detectLanguage, fold, phrasePattern } from "@ai-agents/core";
import type { ScriptedStep } from "./script.ts";

export interface RuleResult {
  tool: string;
  ok: boolean;
  /** The parsed content when it is JSON; the text itself otherwise. */
  data: unknown;
}

export interface RuleContext {
  /** Last message of the person, as it was written. */
  text: string;
  /** What they had written before, oldest first. */
  before: readonly string[];
  /** The last thing that they were told: "yes" depends on what was asked. */
  said: string;
  /** Language of the person. */
  language: Language;
  /** What the tools returned since that message, in order. */
  results: readonly RuleResult[];
}

/** What to do when the person wants something. */
export interface IntentRule {
  intent: string;
  /** Whole words or phrases, without caring about case or accents. The rule with the longest matches wins. */
  when: Record<Language, readonly string[]>;
  /** For what is not a word, such as an email. What it finds counts like a phrase. */
  pattern?: RegExp;
  /**
   * One tool per step, in order. Each one sees the results of the previous ones,
   * and returns undefined when there is nothing else to ask.
   */
  steps?: readonly ((context: RuleContext) => { tool: string; input: unknown } | undefined)[];
  /** Must write the answer from `results`: that is what makes a demo real. */
  answer: Record<Language, (context: RuleContext) => string>;
}

export interface MockRules {
  intents: readonly IntentRule[];
  /** Answers for requests with `outputSchema`, by schema name. */
  structured?: Readonly<Record<string, (request: ModelRequest) => unknown>>;
}

/** A model that does not know says so. Neither text gives data nor promises anything. */
const UNKNOWN: Record<Language, string> = {
  en: "I don't have that information. Would you like to talk to a person?",
  es: "No tengo esa información. ¿Quieres hablar con una persona?",
};
const TOOL_FAILED: Record<Language, string> = {
  en: "I couldn't check that right now. Would you like to talk to a person?",
  es: "No pude consultarlo en este momento. ¿Quieres hablar con una persona?",
};

function parseContent(content: string): unknown {
  try {
    return JSON.parse(content) as unknown;
  } catch {
    return content;
  }
}

const textOf = (message: ModelMessage): string =>
  message.role === "user" ? message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n") : "";

function readContext(messages: readonly ModelMessage[]): RuleContext {
  // Older messages first: a short "ok" keeps the language the person was using.
  const language = messages
    .filter((message) => message.role === "user")
    .reduce<Language>((previous, message) => detectLanguage(textOf(message), previous), "en");

  const lastUser = messages.findLastIndex((message) => message.role === "user");
  const last = messages[lastUser];
  const toolNames = new Map<string, string>();
  const results: RuleResult[] = [];
  for (const message of messages.slice(lastUser + 1)) {
    if (message.role === "assistant") for (const call of message.toolCalls) toolNames.set(call.id, call.name);
    if (message.role === "tool") {
      for (const { callId, ok, content } of message.results) {
        results.push({ tool: toolNames.get(callId) ?? "", ok, data: parseContent(content) });
      }
    }
  }
  const before = messages.slice(0, Math.max(0, lastUser)).flatMap((message) => (message.role === "user" ? [textOf(message)] : []));
  const said = messages.slice(0, Math.max(0, lastUser)).findLast((message) => message.role === "assistant" && message.text !== "");
  return { text: last === undefined ? "" : textOf(last), before, said: said?.role === "assistant" ? said.text : "", language, results };
}

function matchIntent(text: string, intents: readonly IntentRule[]): IntentRule | undefined {
  const folded = fold(text);
  let best: { rule: IntentRule; score: number } | undefined;
  for (const rule of intents) {
    // Both languages: people mix them, and names of services do not change.
    const score = [...rule.when.en, ...rule.when.es]
      .filter((phrase) => folded.search(phrasePattern(phrase)) >= 0)
      .reduce((total, phrase) => total + phrase.length, rule.pattern?.exec(text)?.[0].length ?? 0);
    if (score > (best?.score ?? 0)) best = { rule, score };
  }
  return best?.rule;
}

/** Decides the next step from the request alone: same request, same step. */
export function applyRules(rules: MockRules, request: ModelRequest): ScriptedStep {
  if (request.outputSchema !== undefined) {
    const { name } = request.outputSchema;
    const build = rules.structured?.[name];
    if (build === undefined) throw new AppError("not_supported", `The mock model has no rule for the schema "${name}"`);
    return { text: JSON.stringify(build(request)) };
  }

  const context = readContext(request.messages);
  const { language, results } = context;
  const rule = matchIntent(context.text, rules.intents);
  if (rule === undefined) return { text: UNKNOWN[language] };
  if (results.some(({ ok }) => !ok)) return { text: TOOL_FAILED[language] };

  const next = rule.steps?.[results.length]?.(context);
  if (next === undefined) return { text: rule.answer[language](context) };
  // A real model only sees the tools it is given.
  if (!request.tools?.some(({ name }) => name === next.tool)) return { text: UNKNOWN[language] };
  return { calls: [{ name: next.tool, input: next.input }] };
}
