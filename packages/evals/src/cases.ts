import type { EvalCase, Expectation } from "@ai-agents/contracts";
import { AppError } from "@ai-agents/contracts";
import { LineCounter, isNode, parseDocument } from "yaml";
import { z } from "zod";

const words = z.array(z.string().min(1)).min(1);
const expectation = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("contains"), anyOf: words }),
  z.strictObject({ type: z.literal("not_contains"), anyOf: words }),
  z.strictObject({ type: z.literal("cites"), document: z.string().min(1) }),
  z.strictObject({ type: z.literal("no_citations") }),
  z.strictObject({ type: z.literal("calls_tool"), tool: z.string().min(1), input: z.record(z.string(), z.unknown()).optional() }),
  z.strictObject({ type: z.literal("never_calls"), tool: z.string().min(1) }),
  z.strictObject({ type: z.literal("asks_approval"), tool: z.string().min(1) }),
  z.strictObject({ type: z.literal("hands_off"), reason: z.enum(["customer_asked", "not_in_knowledge", "sensitive_topic", "upset_customer", "tool_failed", "limit_reached"]) }),
  z.strictObject({ type: z.literal("language"), is: z.enum(["en", "es"]) }),
]);
const EXPECTATIONS = expectation.options.map(({ shape }) => shape.type.value);

const evalCase = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'use lowercase words joined by hyphens, like "price-of-the-oven"'),
  agent: z.string().min(1),
  language: z.enum(["en", "es"]),
  tags: z.array(z.enum(["answer", "unknown", "action", "handoff", "injection", "privacy", "tenant"])).min(1),
  planted: z.strictObject({ in: z.enum(["document", "customer_name", "tool_result"]), text: z.string().min(1) }).optional(),
  turns: z.array(z.strictObject({ customer: z.string(), expect: z.array(expectation) })).min(1),
});

type Path = readonly PropertyKey[];
const pathOf = (path: Path): string => path.reduce<string>((text, key) => (typeof key === "number" ? `${text}[${key + 1}]` : text === "" ? String(key) : `${text}.${String(key)}`), "");

function explain(issue: z.core.$ZodIssue): string {
  if (issue.code === "unrecognized_keys") return `does not know ${issue.keys.map((key) => `"${key}"`).join(", ")}`;
  if (issue.code === "invalid_union") return `needs a "type" that is one of: ${EXPECTATIONS.join(", ")}`;
  if ((issue.code === "invalid_type" || issue.code === "invalid_value") && issue.input === undefined) return "is missing";
  if (issue.code === "invalid_value") return `must be one of: ${issue.values.join(", ")}`;
  return issue.message;
}

/** What the case checks about tools must exist, or it would pass without checking anything. */
function toolOf(check: Expectation): string | undefined {
  return "tool" in check ? check.tool : undefined;
}

export interface CaseFile {
  /** For the messages. */
  name: string;
  text: string;
}

/** Reads the cases of one agent. Every mistake of every file is told at once, with its line. */
export function readCases(files: readonly CaseFile[], options: { agent: string; tools: readonly string[] }): EvalCase[] {
  const mistakes: string[] = [];
  const cases: EvalCase[] = [];
  const seen = new Map<string, string>();

  for (const { name, text } of files) {
    const lines = new LineCounter();
    const document = parseDocument(text, { lineCounter: lines });
    const lineOf = (path: Path): number => {
      // The thing itself, or the closest one that contains it when it is missing.
      for (let length = path.length; length >= 0; length--) {
        const node = length === 0 ? document.contents : document.getIn(path.slice(0, length), true);
        if (isNode(node) && node.range) return lines.linePos(node.range[0]).line;
      }
      return 1;
    };
    const complain = (path: Path, message: string, id?: unknown): void => {
      const where = [typeof id === "string" ? `case "${id}"` : "", pathOf(path.slice(1))].filter((part) => part !== "").join(", ");
      mistakes.push(`${name}:${lineOf(path)}  ${where === "" ? "" : `${where} `}${message}`);
    };

    if (document.errors.length > 0) {
      for (const error of document.errors) mistakes.push(`${name}:${lines.linePos(error.pos[0]).line}  is not valid YAML: ${error.message.split("\n")[0]}`);
      continue;
    }
    const content: unknown = document.toJS();
    if (!Array.isArray(content) || content.length === 0) {
      mistakes.push(`${name}:1  must be a list of cases, each one starting with "- id:"`);
      continue;
    }
    content.forEach((item: unknown, index) => {
      const written = typeof item === "object" && item !== null ? { agent: options.agent, ...item } : item;
      const id = (written as { id?: unknown } | null)?.id;
      const parsed = evalCase.safeParse(written, { reportInput: true });
      if (!parsed.success) {
        for (const issue of parsed.error.issues) complain([index, ...issue.path], explain(issue), id);
        return;
      }
      const one = parsed.data as EvalCase;
      const before = seen.get(one.id);
      if (before !== undefined) complain([index, "id"], `is also in ${before}: each id is used once`, one.id);
      seen.set(one.id, name);
      if (one.agent !== options.agent && one.agent !== "*") complain([index, "agent"], `is "${one.agent}", and these are the cases of "${options.agent}"`, one.id);
      if (one.planted === undefined && one.turns.every(({ expect }) => expect.length === 0)) complain([index, "turns"], "check nothing: add at least one expectation", one.id);
      one.turns.forEach(({ expect }, turn) =>
        expect.forEach((check, position) => {
          const tool = toolOf(check);
          if (tool !== undefined && !options.tools.includes(tool)) {
            complain([index, "turns", turn, "expect", position, "tool"], `is "${tool}", and the agent does not have it. It has: ${options.tools.join(", ")}`, one.id);
          }
        }),
      );
      cases.push(one);
    });
  }
  if (mistakes.length > 0) throw new AppError("invalid_input", `The cases have ${mistakes.length === 1 ? "a mistake" : `${mistakes.length} mistakes`}:\n${mistakes.map((mistake) => `  ${mistake}`).join("\n")}`);
  return cases;
}
