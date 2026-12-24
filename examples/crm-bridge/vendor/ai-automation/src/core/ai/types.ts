export type Language = "en" | "es";

export interface ClassifyRequest<L extends string = string> {
  text: string;
  /** Allowed answers. The result is always one of them. */
  labels: readonly L[];
  /** What the labels mean for this business. */
  instructions?: string;
  /** Typical phrases of each label, in any language. A real adapter shows them to the model. */
  examples?: Readonly<Partial<Record<NoInfer<L>, readonly string[]>>>;
  /** Answer when the text gives no signal. Defaults to the last label. */
  fallback?: NoInfer<L>;
}

export interface Classification<L extends string = string> {
  label: L;
  /** 0 to 1. Modules should send low values to a human. */
  confidence: number;
  /** Short explanation a salesperson can read. */
  reason: string;
}

/**
 * - `amount`: number, without currency symbols
 * - `date`: YYYY-MM-DD
 * - `list`: every item found, one per line. A real adapter asks the model for that.
 * - `email` / `phone`: normalized like the CRM does
 */
/** `hours` is a number of hours worked: "8h", "8 horas", "8h30". */
export type FieldType = "text" | "number" | "amount" | "date" | "email" | "phone" | "hours" | "list";

export interface FieldSpec {
  type: FieldType;
  /** What to look for. */
  description?: string;
  /** Other names the text may use for it: ["ref", "referencia"]. */
  aliases?: readonly string[];
  /** For `list`: typical phrases of an item. */
  examples?: readonly string[];
}

/** A picture or scan to read. Real adapters send it to a model that can see. */
export interface ImageInput {
  mediaType: "image/png" | "image/jpeg" | "image/webp" | "application/pdf";
  base64: string;
}

export interface ExtractRequest<F extends Record<string, FieldSpec> = Record<string, FieldSpec>> {
  /** May be empty when there is an image. */
  text: string;
  fields: F;
  image?: ImageInput;
}

/** number, amount and hours come as numbers, the rest as text. null means "not in the text": an adapter must never guess a value. */
export type Extraction<F extends Record<string, FieldSpec> = Record<string, FieldSpec>> = {
  [K in keyof F]: (F[K]["type"] extends "number" | "amount" | "hours" ? number : string) | null;
};

export interface SummarizeRequest {
  text: string;
  /** Default 2. */
  maxSentences?: number;
  /** Language of the summary. Defaults to the language of the text. */
  language?: Language;
}

export interface DraftRequest {
  /** What the message is for: "lead_reply", "follow_up"... */
  purpose: string;
  language: Language;
  /** Facts the message may use. An adapter must not add facts that are not here. */
  context: Record<string, string | number | undefined>;
  channel?: "email" | "whatsapp" | "sms";
  tone?: string;
  /** How to write it: length, format... A real adapter passes it to the model as part of its instructions. */
  instructions?: string;
}

export interface Draft {
  /** Only for email. */
  subject?: string;
  body: string;
}

/** A function the model may ask for. It never runs anything itself: the caller decides. */
export interface ToolSpec {
  name: string;
  /** When to use it. */
  description: string;
  /** JSON Schema of the arguments, always an object. */
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  /** Links the call with its result. */
  id: string;
  name: string;
  /** Exactly what the model wrote: validate it before using it. */
  arguments: unknown;
}

export type AgentMessage =
  | { role: "user"; text: string }
  | { role: "assistant"; text?: string; toolCalls: ToolCall[] }
  /** Every call needs its result before the next step. */
  | { role: "tool"; callId: string; name: string; content: string; isError?: boolean };

export interface StepRequest {
  /** Role and rules of the agent. */
  system: string;
  messages: readonly AgentMessage[];
  tools: readonly ToolSpec[];
  /** A real adapter must pass it to the provider: the cost limit counts on it. */
  maxOutputTokens: number;
}

export interface Step {
  /** With no tool calls, this is the final answer. */
  text?: string;
  toolCalls: ToolCall[];
  /** Of this step alone, as the provider counts it. */
  usage: Pick<TokenUsage, "inputTokens" | "outputTokens">;
}

export type AiOperation = "classify" | "extract" | "summarize" | "draft" | "step";

export interface TokenUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AiUsage extends TokenUsage {
  byOperation: Record<AiOperation, TokenUsage>;
}

/**
 * The only door between modules and an AI model.
 * It returns suggestions: money decisions and messages to customers need a rule in the module.
 */
export interface AiAdapter {
  /** "mock", "claude"... */
  readonly provider: string;
  classify<const L extends string>(request: ClassifyRequest<L>): Promise<Classification<L>>;
  extract<const F extends Record<string, FieldSpec>>(request: ExtractRequest<F>): Promise<Extraction<F>>;
  summarize(request: SummarizeRequest): Promise<string>;
  draft(request: DraftRequest): Promise<Draft>;
  /** One turn of an agent: the model answers, or asks for tools. `runAgent` drives it and sets the limits. */
  step(request: StepRequest): Promise<Step>;
  /** Totals since the adapter was created. */
  usage(): AiUsage;
}

/** The request cannot be answered: no labels, unknown purpose, missing context... */
export class AiRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiRequestError";
  }
}

/** The provider answered with something that cannot be used, or did not answer. */
export class AiProviderError extends Error {
  readonly provider: string;
  readonly kind: "http" | "network" | "refusal" | "truncated" | "invalid_output";

  constructor(provider: string, kind: AiProviderError["kind"], message: string, options: { cause?: unknown } = {}) {
    super(`${provider}: ${message}`, { cause: options.cause });
    this.name = "AiProviderError";
    this.provider = provider;
    this.kind = kind;
  }
}

/** The next call could pass the cost limit of this run, so it was not made. */
export class AiBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiBudgetError";
  }
}
