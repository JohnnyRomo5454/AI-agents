import { AppError, type PendingApproval, type Tool } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { MemoryApprovals } from "../src/index.ts";
import { call, handoffOf, kinds, play, setup, type SetupOptions } from "./helpers.ts";

/** A conversation where the agent has just asked for a confirmation. */
async function waiting(after: Parameters<typeof setup>[0], options: SetupOptions = {}, tool = call("book_visit", { time: "15:00" })) {
  const world = setup([{ calls: [tool] }, ...after], options);
  const first = await play(world.engine.run(world.input("Book it", { runId: "run_1" })));
  const reply = (message: string, extra = {}) =>
    world.engine.run(world.input(message, { runId: "run_2", history: first.messages, ...extra }));
  return { ...world, first, reply };
}

describe("asking for approval", () => {
  it("stops, shows the exact details and runs nothing", async () => {
    const { first, ran, approvals, ref } = await waiting([]);
    expect(kinds(first.events)).toEqual(["approval_needed", "finished"]);
    expect(first.result).toMatchObject({ stop: "waiting_approval", text: "Here is what I will do: Book 15:00 for Laura. Do you confirm?" });
    expect(ran).toHaveLength(0);
    expect(await approvals.get(ref)).toMatchObject({ by: "customer", tool: "book_visit", input: { time: "15:00", name: "Laura" } });
  });

  it("with two bookings in the same step, asks for one and starts neither", async () => {
    const { engine, input, ran } = setup([{ calls: [call("book_visit", { time: "15:00" }), call("book_visit", { time: "17:00" })] }]);
    const { events, messages } = await play(engine.run(input("Book both")));
    expect(kinds(events)).toEqual(["approval_needed", "finished"]);
    expect(ran).toHaveLength(0);
    expect(messages).toContainEqual({
      role: "tool",
      results: [
        { callId: "call_1", ok: true, content: expect.stringContaining("Waiting for the customer") as string },
        { callId: "call_2", ok: false, content: expect.stringContaining("Nothing was done") as string },
      ],
    });
  });

  it("asks for the second booking after doing the first, and does each one once", async () => {
    const { reply, ran, engine, input } = await waiting([{ calls: [call("book_visit", { time: "17:00" })] }, { text: "Both booked." }]);
    const second = await play(reply("yes"));
    expect(second.result.stop).toBe("waiting_approval");
    // The first one is done and the model did not say it: the engine does.
    expect(second.result.text).toBe("This is done: Book 15:00 for Laura. Here is what I will do: Book 17:00 for Laura. Do you confirm?");
    const third = await play(engine.run(input("yes", { runId: "run_3", history: second.messages })));
    expect(third.result).toMatchObject({ stop: "completed", text: "Both booked." });
    expect(ran.map((item) => item.input)).toMatchObject([{ time: "15:00" }, { time: "17:00" }]);
  });

  it("does not ask to approve what nobody can read", async () => {
    const broken: Partial<Tool> = {
      describe: () => {
        throw new Error("no");
      },
    };
    const { engine, input, approvals, ref } = setup([{ calls: [call("book_visit", { time: "15:00" })] }, { text: "I can't book now." }], {
      tools: { book_visit: broken },
    });
    expect((await play(engine.run(input("Book")))).result.stop).toBe("completed");
    expect(await approvals.get(ref)).toBeNull();
  });
});

describe("the answer of the customer", () => {
  it.each(["yes", "sí dale", "Ok, thanks!", "👍🏽", "Siii"])("%s: runs exactly what was shown, without asking the model first", async (message) => {
    const { reply, ran, model } = await waiting([{ text: "Booked, code B-1." }]);
    const { events, result } = await play(reply(message));
    expect(kinds(events)).toEqual(["tool_started:book_visit", "tool_finished:book_visit", "finished"]);
    expect(result.text).toBe("Booked, code B-1.");
    expect(ran).toMatchObject([{ input: { time: "15:00", name: "Laura" }, key: "approval:approval_run_1" }]);
    expect(model.requests).toHaveLength(2);
    expect(JSON.stringify(model.requests[1]?.messages.at(-1))).toContain("B-1");
  });

  it.each(["no", "No, gracias", "mejor no", "cancel it"])("%s: does nothing and the model knows", async (message) => {
    const { reply, ran, model, approvals, ref } = await waiting([{ text: "All right." }]);
    expect((await play(reply(message))).result.text).toBe("All right.");
    expect(ran).toHaveLength(0);
    expect(await approvals.get(ref)).toBeNull();
    expect(JSON.stringify(model.requests[1]?.messages.at(-1))).toContain("The customer said no");
  });

  it.each(["ok but change the time", "Sí, pero a las 5", "yes please cancel", "yes?", "What does it include?"])(
    "%s: is not an approval, cancels the pending one and goes to the model",
    async (message) => {
      const { reply, ran, model, approvals, ref } = await waiting([{ text: "Tell me more." }]);
      expect((await play(reply(message))).result.stop).toBe("completed");
      expect(ran).toHaveLength(0);
      expect(await approvals.get(ref)).toBeNull();
      // The message of the customer is the last thing the model reads.
      expect(model.requests[1]?.messages.at(-1)).toMatchObject({ role: "user", parts: [{ text: message }] });
      expect(JSON.stringify(model.requests[1]?.messages)).toContain("answered something else");
    },
  );

  it("a later `yes` does not bring back what was cancelled", async () => {
    const { reply, ran, engine, input } = await waiting([{ text: "At 5?" }, { text: "What can I do for you?" }]);
    const changed = await play(reply("yes, but at 5"));
    await play(engine.run(input("yes", { runId: "run_3", history: changed.messages })));
    expect(ran).toHaveLength(0);
  });

  it("a `yes` written before the question does not answer it", async () => {
    const { reply, ran } = await waiting([{ text: "Do you confirm 15:00?" }]);
    await play(reply("yes", { sentAt: "2026-01-05T09:59:00Z" }));
    expect(ran).toHaveLength(0);
  });

  it("the button of an older question does not answer the new one", async () => {
    const { reply, ran } = await waiting([{ text: "Do you confirm 15:00?" }]);
    await play(reply("yes", { sentAt: "2026-01-05T10:05:00Z", askedAt: "2026-01-05T09:59:00Z" }));
    expect(ran).toHaveLength(0);
  });

  it("an expired approval does not run", async () => {
    const { reply, ran, clock, model } = await waiting([{ text: "It was too late." }]);
    clock.advance(31 * 60_000);
    await play(reply("yes"));
    expect(ran).toHaveLength(0);
    expect(JSON.stringify(model.requests[1]?.messages.at(-1))).toContain("came too late");
  });

  it("an approval for a tool that the agent lost does not run", async () => {
    const { reply, ran, agent } = await waiting([{ text: "I can't do it any more." }]);
    await play(reply("yes", { blueprint: { ...agent, tools: ["find_slots"] } }));
    expect(ran).toHaveLength(0);
  });

  it("asking for a person cancels it", async () => {
    const { reply, ran, approvals, ref, model } = await waiting([]);
    const { result, events } = await play(reply("yes, but let me talk to a person"));
    expect(result).toMatchObject({ stop: "handed_off", text: "A person will write to you here." });
    expect(handoffOf(events)?.summary).toContain("Missing: Book 15:00 for Laura");
    expect(ran).toHaveLength(0);
    expect(await approvals.get(ref)).toBeNull();
    expect(model.requests).toHaveLength(1);
  });

  it("asks and answers in Spanish", async () => {
    const { engine, input, ran } = setup([{ calls: [call("book_visit", { time: "15:00" })] }, { text: "Listo." }]);
    const first = await play(engine.run(input("Hola, quiero una visita")));
    expect(first.result.text).toBe("Voy a hacer esto: Reservar a las 15:00 para Laura. ¿Lo confirmas?");
    await play(engine.run(input("sí", { runId: "run_2", language: "es", history: first.messages })));
    expect(ran).toHaveLength(1);
  });
});

describe("approvals of the staff", () => {
  const refund = call("refund", { usd: 80 });
  const decide = async (approved: boolean, after: Parameters<typeof setup>[0]) => {
    const world = await waiting(after, {}, refund);
    const input = {
      runId: "run_2",
      conversationId: "conv_1",
      blueprint: world.agent,
      language: "en" as const,
      history: world.first.messages,
      approvalId: "approval_run_1",
      approved,
    };
    return { ...world, decision: input };
  };

  it("runs when they approve, and the customer gets the news", async () => {
    const { engine, decision, first, ran } = await decide(true, [{ text: "Your refund is on its way." }]);
    expect(first.result.text).toContain("I asked the team to approve this: Refund $80.");
    expect((await play(engine.decide(decision))).result.text).toBe("Your refund is on its way.");
    expect(ran).toMatchObject([{ tool: "refund", input: { usd: 80 } }]);
  });

  it("does not run when they reject", async () => {
    const { engine, decision, ran, model } = await decide(false, [{ text: "It was not approved." }]);
    await play(engine.decide(decision));
    expect(ran).toHaveLength(0);
    expect(JSON.stringify(model.requests[1]?.messages.at(-1))).toContain("did not approve");
  });

  it("the customer cannot approve for them, and the request keeps waiting", async () => {
    const { reply, ran, approvals, ref, engine, decision } = await decide(true, [{ text: "The team will answer soon." }, { text: "Done." }]);
    await play(reply("yes"));
    expect(ran).toHaveLength(0);
    expect(await approvals.get(ref)).not.toBeNull();
    await play(engine.decide({ ...decision, runId: "run_3" }));
    expect(ran).toHaveLength(1);
  });

  it("the staff cannot confirm for the customer", async () => {
    const world = await waiting([]);
    const { result } = await play(
      world.engine.decide({ runId: "run_2", conversationId: "conv_1", blueprint: world.agent, language: "en", history: [], approvalId: "approval_run_1", approved: true }),
    );
    expect(result).toMatchObject({ stop: "completed", text: "", steps: 0 });
    expect(world.ran).toHaveLength(0);
    expect(await world.approvals.get(world.ref)).not.toBeNull();
  });

  it("a new request does not silently replace the one that waits", async () => {
    const { reply, approvals, ref } = await decide(true, [{ calls: [call("book_visit", { time: "15:00" })] }, { text: "One at a time." }]);
    expect((await play(reply("Book me at 15:00 too"))).result.stop).toBe("completed");
    expect(await approvals.get(ref)).toMatchObject({ tool: "refund" });
  });
});

describe("an external action never happens twice", () => {
  it("two `yes` at the same time", async () => {
    const { engine, input, first, ran } = await waiting([{ text: "Booked." }]);
    const answers = await Promise.all(
      ["run_2", "run_3"].map((runId) => play(engine.run(input("yes", { runId, history: first.messages })))),
    );
    expect(ran).toHaveLength(1);
    expect(answers.map(({ result }) => result.text).sort()).toEqual(["Booked.", "I already have your answer, thank you."]);
  });

  it("two decisions of the staff at the same time", async () => {
    const world = await waiting([{ text: "Refunded." }], {}, call("refund", { usd: 80 }));
    const decide = (runId: string) =>
      play(world.engine.decide({ runId, conversationId: "conv_1", blueprint: world.agent, language: "en", history: [], approvalId: "approval_run_1", approved: true }));
    const results = await Promise.all([decide("run_2"), decide("run_3")]);
    expect(world.ran).toHaveLength(1);
    expect(results.map(({ result }) => result.text).sort()).toEqual(["", "Refunded."]);
  });

  it("the same `yes` processed again after the process died, once the action was done", async () => {
    const { reply, ran, model } = await waiting([{ fails: new AppError("internal", "The process dies here") }, { text: "Booked, code B-1." }]);
    await play(reply("yes"));
    const again = await play(reply("yes"));
    expect(ran).toHaveLength(1);
    expect(again.result).toMatchObject({ stop: "completed", text: "Booked, code B-1." });
    expect(JSON.stringify(model.requests.at(-1)?.messages.at(-1))).toContain("B-1");
  });

  it("the same `yes` processed again when nobody knows if the action was done", async () => {
    const { reply, ran, ledger, ref, approvals } = await waiting([]);
    await approvals.take(ref, "approval_run_1");
    await ledger.begin(ref.tenantId, { key: "approval:approval_run_1", conversationId: "conv_1", runId: "run_2", tool: "book_visit", input: { time: "15:00", name: "Laura" } });
    const { result, events } = await play(reply("yes"));
    expect(ran).toHaveLength(0);
    expect(result.stop).toBe("handed_off");
    expect(handoffOf(events)).toMatchObject({ reason: "tool_failed", summary: expect.stringContaining("check whether this was done: Book 15:00") as string });
  });

  it("the message that asked for it processed again: it shows the same question, and is not its own answer", async () => {
    const { engine, input, model, ran } = setup([{ calls: [call("book_visit", { time: "15:00" })] }]);
    const first = await play(engine.run(input("ok")));
    const again = await play(engine.run(input("ok")));
    expect(again.result.text).toBe(first.result.text);
    expect(again.events.find(({ type }) => type === "approval_needed")).toEqual(first.events.find(({ type }) => type === "approval_needed"));
    expect(model.requests).toHaveLength(1);
    expect(ran).toHaveLength(0);
  });

  it("a timeout: it goes to a person, who knows what to check", async () => {
    const { reply, ran } = await waiting([], { tools: { book_visit: { timeoutMs: 5, run: () => new Promise(() => {}) } } });
    const { result, events } = await play(reply("yes"));
    expect(ran).toHaveLength(1);
    expect(result).toMatchObject({ stop: "handed_off", text: "A person will write to you here." });
    expect(handoffOf(events)?.summary).toContain("check whether this was done: Book 15:00 for Laura");
  });

  it("asked for again later, when nobody knows how the first time ended", async () => {
    const { reply, ran, engine, input } = await waiting([{ calls: [call("book_visit", { time: "15:00" })] }], {
      tools: { book_visit: { timeoutMs: 5, run: () => new Promise(() => {}) } },
    });
    const lost = await play(reply("yes"));
    const again = await play(engine.run(input("Book it again", { runId: "run_3", history: lost.messages })));
    expect(again.result.stop).toBe("handed_off");
    expect(ran).toHaveLength(1);
  });

  it("a cancellation while it runs: it also goes to a person", async () => {
    const controller = new AbortController();
    const { reply, ran } = await waiting([], {
      tools: {
        book_visit: {
          run: () => {
            controller.abort();
            return new Promise(() => {});
          },
        },
      },
    });
    const { result } = await play(reply("yes", { signal: controller.signal }));
    expect(result.stop).toBe("handed_off");
    expect(ran).toHaveLength(1);
  });

  it("the model asks again for what was just approved and done", async () => {
    const { reply, ran, model } = await waiting([{ calls: [call("book_visit", { name: "Laura", time: "15:00" })] }, { text: "Booked." }]);
    expect((await play(reply("yes"))).result.stop).toBe("completed");
    expect(ran).toHaveLength(1);
    expect(JSON.stringify(model.requests.at(-1)?.messages.at(-1))).toContain("was not repeated");
  });

  it("a clear rejection of the other system is not a doubt: the model can offer something else", async () => {
    const { reply, model } = await waiting([{ text: "Somebody took it. 17:00?" }], {
      tools: { book_visit: { run: () => Promise.reject(new AppError("conflict", "slot 77 taken")) } },
    });
    const { result } = await play(reply("yes"));
    expect(result).toMatchObject({ stop: "completed", text: "Somebody took it. 17:00?" });
    expect(JSON.stringify(model.requests[1]?.messages.at(-1))).toContain("no longer available");
  });

  it("without approval: the same call twice in a step, and again in the next one", async () => {
    const send = call("send_message", { text: "Hi" });
    const { engine, input, ran } = setup([{ calls: [send, send] }, { text: "Sent." }]);
    await play(engine.run(input("Tell them")));
    expect(ran).toHaveLength(1);
    const later = setup([{ calls: [send] }, { calls: [send] }, { text: "Sent." }]);
    await play(later.engine.run(later.input("Tell them")));
    expect(later.ran).toHaveLength(1);
  });

  it("without approval: the whole request is processed again", async () => {
    const send = call("send_message", { text: "Hi" });
    const { engine, input, ran } = setup([{ calls: [send] }, { text: "Sent." }, { calls: [send] }, { text: "Sent." }]);
    await play(engine.run(input("Tell them")));
    expect((await play(engine.run(input("Tell them")))).result.text).toBe("Sent.");
    expect(ran).toHaveLength(1);
  });

  it("without approval: processed again, and the model writes it with other words", async () => {
    const { engine, input, ran } = setup([
      { calls: [call("send_message", { text: "Hi" })] },
      { text: "Sent." },
      { calls: [call("send_message", { text: "Hello" })] },
    ]);
    await play(engine.run(input("Tell them")));
    expect((await play(engine.run(input("Tell them")))).result.stop).toBe("handed_off");
    expect(ran).toHaveLength(1);
  });

  it("another request with the same words is another action", async () => {
    const send = call("send_message", { text: "Hi" });
    const { engine, input, ran } = setup([{ calls: [send] }, { text: "Sent." }, { calls: [send] }, { text: "Sent." }]);
    await play(engine.run(input("Tell them")));
    await play(engine.run(input("Tell them again", { runId: "run_2" })));
    expect(new Set(ran.map(({ key }) => key)).size).toBe(2);
  });

  it("nothing starts if it cannot be written down first", async () => {
    const { engine, input, ran, ledger } = setup([{ calls: [call("send_message", { text: "Hi" })] }, { text: "I couldn't." }]);
    ledger.begin = () => Promise.reject(new Error("db down"));
    expect((await play(engine.run(input("Tell them")))).result.stop).toBe("completed");
    expect(ran).toHaveLength(0);
  });

  it("the model is down after the action: the customer still learns that it is done", async () => {
    const { reply } = await waiting([{ fails: new AppError("unauthorized", "Bad key") }]);
    const { result } = await play(reply("yes"));
    expect(result.stop).toBe("failed");
    expect(result.text).toMatch(/^This is done: Book 15:00 for Laura\. I'm having a problem/);
  });

  it("the model stops in the middle of the news: the customer still learns that it is done", async () => {
    const { reply } = await waiting([{ cut: "Great, I" }]);
    expect((await play(reply("yes"))).result.text).toContain("This is done: Book 15:00 for Laura.");
  });
});

describe("MemoryApprovals", () => {
  const approval: PendingApproval = { id: "a", tool: "t", by: "customer", description: "d", input: {}, expiresAt: "2026-01-05T10:00:00Z" };

  it("keeps each conversation and each tenant apart", async () => {
    const { ref } = setup([]);
    const approvals = new MemoryApprovals();
    await approvals.set(ref, approval);
    expect(await approvals.get({ ...ref, conversationId: "conv_2" })).toBeNull();
    expect(await approvals.take({ ...ref, tenantId: "other" as typeof ref.tenantId }, "a")).toBeNull();
    expect(await approvals.take(ref, "b")).toBeNull();
    expect(await approvals.take(ref, "a")).toEqual(approval);
    expect(await approvals.take(ref, "a")).toBeNull();
  });
});
