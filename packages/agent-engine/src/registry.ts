import { AppError, type AgentBlueprint, type ModelTool, type Tool } from "@ai-agents/contracts";
import { z } from "zod";

/** The engine offers this one to every agent, so no other tool can take its name. */
export const REQUEST_HUMAN = "request_human";

/** The yes of the customer, for a model that is not ours. Ours does not need it: the engine reads the answer before asking it. */
export const CONFIRM_ACTION = "confirm_action";

const RESERVED: ReadonlySet<string> = new Set([REQUEST_HUMAN, CONFIRM_ACTION]);

const NAME = /^[a-z][a-z0-9_]{0,63}$/;

export interface RegisteredTool {
  tool: Tool;
  /** What the model sees. */
  definition: ModelTool;
}

/** Gives a tool its exact types while it is written, and lets it live in a list with the others. */
export const defineTool = <Input, Output>(tool: Tool<Input, Output>): Tool => tool;

/** All the tools that exist. Each agent sees only the ones of its blueprint. Mistakes show when the program starts. */
export class ToolRegistry {
  readonly #tools = new Map<string, RegisteredTool>();

  constructor(tools: readonly Tool[]) {
    for (const tool of tools) {
      const problem = problemWith(tool) ?? (this.#tools.has(tool.name) ? "is registered twice" : undefined);
      if (problem !== undefined) throw new AppError("invalid_input", `The tool "${tool.name}" ${problem}`);
      this.#tools.set(tool.name, { tool, definition: define(tool) });
    }
  }

  /** In the order of the blueprint: the same request every time is what the cache of the provider needs. */
  forAgent(blueprint: Pick<AgentBlueprint, "id" | "tools">): ReadonlyMap<string, RegisteredTool> {
    return new Map(
      blueprint.tools.map((name) => {
        const found = this.#tools.get(name);
        if (found === undefined) throw new AppError("invalid_input", `The agent "${blueprint.id}" asks for the unknown tool "${name}"`);
        return [name, found];
      }),
    );
  }
}

function problemWith(tool: Tool): string | undefined {
  if (!NAME.test(tool.name)) return "needs a name in snake_case";
  if (RESERVED.has(tool.name)) return "has a name reserved by the engine";
  if (tool.description.trim() === "") return "needs a description: the model decides with it";
  if (tool.approval !== "none" && tool.describe === undefined) return "needs `describe`: a person must read what is being approved";
  if (tool.timeoutMs !== undefined && !(tool.timeoutMs > 0)) return "needs a timeout above 0";
  return undefined;
}

function define(tool: Tool): ModelTool {
  let inputSchema: Record<string, unknown>;
  try {
    inputSchema = z.toJSONSchema(tool.input, { io: "input" });
  } catch (cause) {
    throw new AppError("invalid_input", `The input of the tool "${tool.name}" cannot be explained to a model as JSON Schema`, { cause });
  }
  if (inputSchema.type !== "object") throw new AppError("invalid_input", `The input of the tool "${tool.name}" must be an object`);
  return { name: tool.name, description: tool.description, inputSchema };
}
