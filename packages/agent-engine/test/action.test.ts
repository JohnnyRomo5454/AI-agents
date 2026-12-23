import type { ActionInput, ModelMessage } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { CONFIRM_ACTION, REQUEST_HUMAN } from "../src/index.ts";
import { setup, type SetupOptions } from "./helpers.ts";

/** A model that is not ours asks for one action at a time, as a voice platform does. */
function outside(options: SetupOptions = {}) {
  const world = setup([], options);
  const history: ModelMessage[] = [];
  let count = 0;
  const act = async (said: string, name: string, input: unknown = {}, extra: Partial<ActionInput> = {}) => {
    const report = await world.engine.act({
      runId: `act_${++count}`,
      conversationId: "conv_1",
      blueprint: world.agent,
      language: "en",
      history: [...history],
      said,
      call: { name, input },
      ...extra,
    });
    history.push(...report.messages);
    return report;
  };
  return { ...world, act, history };
}

const three = { time: "15:00" };

describe("one action of another model", () => {
  it("runs a read and gives its result", async () => {
    const { act, model } = outside();
    expect(await act("Is Monday free?", "find_slots", { day: "monday" })).toMatchObject({ status: "done", tool: "find_slots", input: { day: "monday" }, data: ["15:00"], text: "" });
    expect(model.requests).toHaveLength(0);
  });

  it("asks for the yes, and does it only once with it", async () => {
    const { act, ran } = outside();
    const asked = await act("Book it at three", "book_visit", three);
    expect(asked).toMatchObject({ status: "needs_yes", tool: "book_visit", description: "Book 15:00 for Laura" });
    expect(asked.text).toContain("Do you confirm?");
    expect(ran).toHaveLength(0);
    expect(await act("Yes, please", CONFIRM_ACTION)).toMatchObject({ status: "done", tool: "book_visit", data: { code: "B-1" } });
    expect(await act("", CONFIRM_ACTION)).toMatchObject({ status: "not_done" });
    expect(ran).toHaveLength(1);
  });

  it.each([
    ["No, thanks", "said no"],
    ["", "did not say yes"],
    ["How long does it take?", "did not say yes"],
  ])("does nothing when that model says yes and the customer said %j", async (said, reason) => {
    const { act, ran } = outside();
    await act("Book it", "book_visit", three);
    const report = await act(said, CONFIRM_ACTION);
    expect(report.status).toBe("not_done");
    expect(report.reason).toContain(reason);
    expect((await act("yes", CONFIRM_ACTION)).status).toBe("not_done");
    expect(ran).toHaveLength(0);
  });

  it("takes the same action again, with a yes, as the yes", async () => {
    const { act, ran } = outside();
    await act("Book it", "book_visit", three);
    expect((await act("Yes", "book_visit", three)).status).toBe("done");
    expect(ran).toHaveLength(1);
  });

  it("does not take a yes for other details", async () => {
    const { act, ran } = outside();
    await act("Book it", "book_visit", three);
    expect(await act("Yes", "book_visit", { time: "17:00" })).toMatchObject({ status: "needs_yes", input: { time: "17:00" } });
    expect(ran).toHaveLength(0);
  });

  it("does not take a yes that comes too late", async () => {
    const { act, clock, ran } = outside();
    await act("Book it", "book_visit", three);
    clock.advance(3 * 24 * 60 * 60_000);
    expect(await act("Yes", CONFIRM_ACTION)).toMatchObject({ status: "not_done" });
    expect(ran).toHaveLength(0);
  });

  it("does it once when the same request arrives twice", async () => {
    const { act, ran } = outside();
    await act("Book it", "book_visit", three, { runId: "ask" });
    expect((await act("Book it", "book_visit", three, { runId: "ask" })).status).toBe("needs_yes");
    const history: ModelMessage[] = [];
    const first = await act("Yes", CONFIRM_ACTION, {}, { runId: "yes", history });
    const second = await act("Yes", CONFIRM_ACTION, {}, { runId: "yes", history });
    expect([first.status, second.status, second.data]).toEqual(["done", "done", first.data]);
    expect(ran).toHaveLength(1);
  });

  it("does not repeat an action without a yes when the same request arrives twice", async () => {
    const { act, ran } = outside();
    for (let i = 0; i < 2; i++) expect(await act("Tell them", "send_message", { text: "hi" }, { runId: "same", history: [] })).toMatchObject({ status: "done", data: "sent" });
    expect(ran).toHaveLength(1);
  });

  it("gives a tool that it does not have, or bad details, back without running", async () => {
    const { act, ran } = outside();
    expect((await act("Hi", "delete_all")).reason).toContain("no tool called");
    expect((await act("Hi", "find_slots", { day: 4 })).reason).toContain("Invalid input");
    expect(ran).toHaveLength(0);
  });

  it("passes to a person when they ask for one, whatever the model wants", async () => {
    const { act, ran } = outside();
    await act("Book it", "book_visit", three);
    expect(await act("I want to talk to a person", CONFIRM_ACTION)).toMatchObject({ status: "handed_off", handoff: { reason: "customer_asked" } });
    expect(ran).toHaveLength(0);
    expect((await act("ok", REQUEST_HUMAN, { reason: "sensitive_topic", summary: "x" })).handoff?.reason).toBe("sensitive_topic");
  });

  it("leaves for the staff what is for the staff", async () => {
    const { act, ran } = outside();
    const report = await act("I want my money", "refund", { usd: 20 });
    expect(report.status).toBe("needs_staff");
    expect((await act("yes", CONFIRM_ACTION)).status).toBe("not_done");
    expect(ran).toHaveLength(0);
  });

  it("stops a model that turns in circles, and starts again when the customer speaks", async () => {
    const { act } = outside();
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) seen.push((await act(i === 0 ? "Monday?" : "", "find_slots", { day: "monday" })).status);
    expect(seen.slice(0, 2)).toEqual(["done", "done"]);
    expect(seen[2]).not.toBe("done");
    expect((await act("Sorry, Monday?", "find_slots", { day: "monday" })).status).toBe("done");
  });

  it("tells the other model what it can ask for", () => {
    const { engine, agent } = outside();
    expect(engine.actionsOf(agent).map(({ name }) => name)).toEqual([...agent.tools, CONFIRM_ACTION, REQUEST_HUMAN]);
    expect(engine.actionsOf({ ...agent, tools: ["find_slots"] }).map(({ name }) => name)).toEqual(["find_slots", REQUEST_HUMAN]);
  });
});
