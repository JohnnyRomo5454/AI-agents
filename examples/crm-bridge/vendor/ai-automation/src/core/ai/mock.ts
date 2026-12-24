import { fillTemplate } from "../utils/template.ts";
import { DEFAULT_RULES, DEFAULT_TEMPLATES, type DraftTemplate, type KeywordRule } from "./mock-rules.ts";
import { crmAgent, type MockAgent } from "./mock-agent.ts";
import { demoImageText } from "./demo-image.ts";
import { findField } from "./parse.ts";
import { fold, phrasePattern, splitSentences } from "./text.ts";
import {
  AiRequestError,
  type AiAdapter,
  type AiOperation,
  type AiUsage,
  type Classification,
  type ClassifyRequest,
  type Draft,
  type DraftRequest,
  type ExtractRequest,
  type Extraction,
  type FieldSpec,
  type Step,
  type StepRequest,
  type SummarizeRequest,
} from "./types.ts";
import { UsageMeter } from "./usage.ts";

export interface MockAiOptions {
  /** Added to the default rules. Use `replaceRules` to start from zero. */
  rules?: readonly KeywordRule[];
  replaceRules?: boolean;
  /** Added to the default templates. The same purpose overrides the default. */
  templates?: Readonly<Record<string, DraftTemplate>>;
  /** Decides each step of an agent. Defaults to one that works a lead with CRM tools. */
  agent?: MockAgent;
}

interface Vote {
  label: string;
  keyword: string;
  weight: number;
}

/** "I don't need it today": a negation shortly before the keyword, in the same clause, cancels it. */
const NEGATION_BEFORE =
  /(?<![\p{L}\p{N}])(?:not|never|don't|dont|doesn't|isn't|aren't|won't|no (?:necesito|quiero|es|esta|estoy|estamos|hace falta)|nunca)(?: [\p{L}\p{N}']+){0,3} $/u;

/** Rough size, about 4 characters per token. Real adapters report the provider's own count. */
function estimateTokens(value: unknown): number {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return Math.ceil(text.length / 4);
}

/**
 * Deterministic stand-in for a language model: the same input always gives the same output.
 * It works with keywords, patterns and templates, so tests and demos need no key and cost nothing.
 */
/** Rough cost of reading one picture, for the demo's usage line. */
const IMAGE_TOKENS = 1000;

export class MockAi implements AiAdapter {
  readonly provider = "mock";

  readonly #rules: readonly KeywordRule[];
  readonly #templates: ReadonlyMap<string, DraftTemplate>;
  readonly #agent: MockAgent;
  readonly #meter = new UsageMeter();

  constructor(options: MockAiOptions = {}) {
    this.#rules = [...(options.replaceRules ? [] : DEFAULT_RULES), ...(options.rules ?? [])];
    this.#templates = new Map(Object.entries({ ...DEFAULT_TEMPLATES, ...options.templates }));
    this.#agent = options.agent ?? crmAgent;
  }

  async classify<const L extends string>(request: ClassifyRequest<L>): Promise<Classification<L>> {
    return this.#done("classify", request, this.#classify(request));
  }

  #classify<const L extends string>(request: ClassifyRequest<L>): Classification<L> {
    const fallback = request.fallback ?? request.labels.at(-1);
    if (fallback === undefined) throw new AiRequestError("classify needs at least one label");
    if (!request.labels.includes(fallback)) throw new AiRequestError(`Fallback "${fallback}" is not one of the labels`);

    const votes = this.#vote(request.text, request.labels, request.examples);
    if (votes.length === 0) {
      return { label: fallback, confidence: 0.3, reason: "No clear signals in the text" };
    }

    const scores = request.labels.map((label) => ({
      label,
      score: votes.filter((vote) => vote.label === label).reduce((sum, vote) => sum + vote.weight, 0),
    }));
    // On a tie, the label listed first wins.
    const best = scores.reduce((top, item) => (item.score > top.score ? item : top));
    const total = scores.reduce((sum, item) => sum + item.score, 0);
    // Agreement between signals, scaled so that a single weak signal never looks certain.
    const confidence = (best.score / total) * (1 - 0.5 / (1 + best.score));
    const keywords = votes.filter((vote) => vote.label === best.label).map((vote) => `"${vote.keyword}"`);

    return {
      label: best.label,
      confidence: Math.round(confidence * 100) / 100,
      reason: `Mentions ${keywords.join(", ")}`,
    };
  }

  async extract<const F extends Record<string, FieldSpec>>(request: ExtractRequest<F>): Promise<Extraction<F>> {
    const seen = request.image ? demoImageText(request.image) : "";
    const text = [request.text, seen].filter(Boolean).join("\n");
    const found = Object.fromEntries(
      Object.entries(request.fields).map(([name, spec]) => [name, findField(text, name, spec)]),
    ) as Extraction<F>;
    // The bytes of a picture are not text: count it as a flat placeholder, real models price it by its size.
    const counted = request.image ? { ...request, image: " ".repeat(IMAGE_TOKENS * 4) } : request;
    return this.#done("extract", counted, found);
  }

  /** Picks the most informative sentences and keeps their order. It cannot translate. */
  async summarize(request: SummarizeRequest): Promise<string> {
    const { text, maxSentences = 2 } = request;
    if (!Number.isInteger(maxSentences) || maxSentences < 1) {
      throw new AiRequestError("maxSentences must be an integer >= 1");
    }
    const labels = [...new Set(this.#rules.map((rule) => rule.label))];
    const summary = splitSentences(text)
      .map((sentence, index) => ({
        sentence,
        index,
        score: this.#vote(sentence, labels).length * 2 + (/\d/.test(sentence) ? 1 : 0) + (index === 0 ? 1 : 0),
      }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, maxSentences)
      .sort((a, b) => a.index - b.index)
      .map((item) => item.sentence)
      .join(" ");

    return this.#done("summarize", request, summary);
  }

  async draft(request: DraftRequest): Promise<Draft> {
    const template = this.#templates.get(request.purpose)?.[request.language];
    if (!template) throw new AiRequestError(`No mock template for "${request.purpose}" in "${request.language}"`);

    const missing = (name: string): Error =>
      new AiRequestError(`The "${request.purpose}" draft needs "${name}" in the context`);
    const fill = (text: string): string => fillTemplate(text, request.context, missing);

    const { channel = "email" } = request;
    const draft: Draft = { body: fill(template.body) };
    if (channel === "email" && template.subject !== undefined) draft.subject = fill(template.subject);
    return this.#done("draft", request, draft);
  }

  async step(request: StepRequest): Promise<Step> {
    const made = request.messages.filter((message) => message.role === "assistant").flatMap((message) => message.toolCalls).length;
    const { text, calls = [] } = this.#agent(request, { classify: (item) => this.#classify(item) });
    const step = {
      ...(text !== undefined && { text }),
      toolCalls: calls.map((call, index) => ({ id: `call_${made + index + 1}`, ...call })),
    };
    const usage = { inputTokens: estimateTokens(request), outputTokens: estimateTokens(step) };
    this.#meter.record("step", usage.inputTokens, usage.outputTokens);
    return { ...step, usage };
  }

  usage(): AiUsage {
    return this.#meter.totals();
  }

  /**
   * Finds the keywords of the requested labels, longest first. Matched text is blanked out,
   * so "not urgent" does not count again as "urgent". Negated keywords do not vote.
   */
  #vote(text: string, labels: readonly string[], examples: Readonly<Partial<Record<string, readonly string[]>>> = {}): Vote[] {
    const given = Object.entries(examples).map(([label, keywords = []]) => ({ label, keywords, weight: 2 }));
    // With examples, the rules about other things must not use up the words.
    const rules = given.length > 0 ? this.#rules.filter((rule) => labels.includes(rule.label)) : this.#rules;
    const candidates = [...given, ...rules]
      .flatMap(({ label, keywords, weight = 1 }) => keywords.map((keyword) => ({ label, keyword, weight })))
      .sort((a, b) => b.keyword.length - a.keyword.length);

    let rest = fold(text);
    const votes: Vote[] = [];
    for (const candidate of candidates) {
      let asserted = false;
      rest = rest.replace(phrasePattern(candidate.keyword), (match: string, offset: number, whole: string) => {
        asserted ||= !NEGATION_BEFORE.test(whole.slice(0, offset));
        return "#".repeat(match.length);
      });
      if (asserted && labels.includes(candidate.label)) votes.push(candidate);
    }
    return votes;
  }

  #done<T>(operation: AiOperation, request: unknown, result: T): T {
    this.#meter.record(operation, estimateTokens(request), estimateTokens(result));
    return result;
  }
}
