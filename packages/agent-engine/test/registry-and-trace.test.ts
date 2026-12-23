import { AppError, type Tool } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ToolRegistry, defineTool } from "../src/index.ts";
import { call, createTools, play, setup } from "./helpers.ts";

const good = createTools().tools[0] as Tool;

describe("ToolRegistry", () => {
  it("explains the input to the model as JSON Schema, in the order of the blueprint", () => {
    const registry = new ToolRegistry(createTools().tools);
    const tools = [...registry.forAgent({ id: "a", tools: ["book_visit", "find_slots"] }).values()];
    expect(tools.map(({ definition }) => definition.name)).toEqual(["book_visit", "find_slots"]);
    // `name` has a default, so the model does not have to send it.
    expect(tools[0]?.definition.inputSchema).toMatchObject({ type: "object", required: ["time"] });
  });

  it.each<[string, Tool[], RegExp]>([
    ["a repeated name", [good, good], /registered twice/],
    ["a bad name", [{ ...good, name: "Find Slots" }], /snake_case/],
    ["the name of the engine's own tool", [{ ...good, name: "request_human" }], /reserved/],
    ["an approval that nobody could read", [{ ...good, approval: "customer" }], /describe/],
    ["no description", [{ ...good, description: " " }], /description/],
    ["an impossible timeout", [{ ...good, timeoutMs: 0 }], /timeout/],
    ["an input that is not an object", [{ ...good, input: z.string() }], /must be an object/],
    ["an input that JSON cannot carry", [{ ...good, input: z.object({ at: z.date() }) }], /JSON Schema/],
  ])("rejects %s when the program starts", (_, tools, reason) => {
    expect(() => new ToolRegistry(tools)).toThrow(reason);
    expect(() => new ToolRegistry(tools)).toThrow(AppError);
  });

  it("does not let an agent ask for a tool that does not exist", () => {
    expect(() => new ToolRegistry([good]).forAgent({ id: "support", tools: ["nope"] })).toThrow(/"support" asks for the unknown tool "nope"/);
  });

  it("accepts the example of docs/agent-engine.md, with its exact types", async () => {
    const cancelled: string[] = [];
    const calendar = { cancel: async (tenant: string, code: string, key: string) => void cancelled.push(`${tenant} ${code} ${key}`) };
    const cancelVisit = defineTool({
      name: "cancel_visit",
      description: "Cancels a visit. Use it only with a code that the customer gave.",
      input: z.object({ code: z.string().regex(/^BH-\d+$/) }),
      effect: "external",
      approval: "customer",
      describe: ({ code }, language) => (language === "es" ? `cancelar la visita ${code}` : `cancel the visit ${code}`),
      run: ({ code }, { tenantId, idempotencyKey }) => calendar.cancel(tenantId, code, idempotencyKey),
    });
    const { engine, input } = setup([{ calls: [call("cancel_visit", { code: "BH-1" })] }, { text: "Cancelled." }], {
      deps: { tools: new ToolRegistry([cancelVisit]) },
      blueprint: { tools: ["cancel_visit"] },
    });
    const { result, messages } = await play(engine.run(input("Cancel BH-1")));
    expect(result.text).toContain("cancel the visit BH-1. Do you confirm?");
    await play(engine.run(input("yes", { runId: "run_2", history: messages })));
    expect(cancelled).toEqual(["bright-home BH-1 approval:approval_run_1"]);
  });
});

describe("trace", () => {
  const steps = [{ calls: [call("save_note", { text: "Laura, 12 Oak St, laura@example.test" })] }, { text: "Saved for Laura." }];

  it("has every step in order, with ids, time, tokens and cost", async () => {
    const world = setup(steps, {
      tools: { save_note: { run: async () => world.clock.advance(250) } },
    });
    const { result } = await play(world.engine.run(world.input("Save this")));
    expect(world.trace.map(({ index, kind, name }) => [index, kind, name])).toEqual([
      [0, "model", "mock-1"],
      [1, "tool", "save_note"],
      [2, "model", "mock-1"],
    ]);
    expect(world.trace[1]).toMatchObject({ tenantId: "bright-home", conversationId: "conv_1", runId: "run_1", ms: 250, ok: true });
    expect(world.trace.reduce((total, step) => total + (step.costUsd ?? 0), 0)).toBeCloseTo(result.costUsd, 12);
    expect(world.trace[0]?.usage?.inputTokens).toBeGreaterThan(0);
  });

  it("says nothing about the person by default, and never shows contact data", async () => {
    const closed = setup(steps);
    await play(closed.engine.run(closed.input("Save this")));
    expect(JSON.stringify(closed.trace)).not.toMatch(/Laura|Oak/);

    const open = setup(steps, { deps: { options: { traceValues: true } } });
    await play(open.engine.run(open.input("Save this")));
    expect(JSON.stringify(open.trace)).toContain("Saved for Laura");
    expect(JSON.stringify(open.trace)).not.toContain("laura@example.test");
  });

  it("does not break or delay the run when the sink fails", async () => {
    const { engine, input, logs } = setup([{ text: "Hi" }], {
      deps: {
        trace: {
          record: () => {
            throw new Error("disk full");
          },
        },
      },
    });
    expect((await play(engine.run(input("Hi")))).result.stop).toBe("completed");
    expect(logs.join()).toContain("Trace step lost");
  });

  it("writes the ids of the run in every log line", async () => {
    const { engine, input, logs } = setup([{ calls: [call("nope", {})] }, { text: "Hi" }]);
    await play(engine.run(input("Hi")));
    expect(logs.length).toBeGreaterThan(0);
    for (const line of logs) expect(JSON.parse(line)).toMatchObject({ tenantId: "bright-home", conversationId: "conv_1", runId: "run_1" });
  });
});
