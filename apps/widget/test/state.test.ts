import { describe, expect, it } from "vitest";
import type { Message } from "../src/protocol.ts";
import { currentOptions, initialState, isThinking, reduce, type Action, type State } from "../src/state.ts";

const message = (id: string, author: Message["author"], more: Partial<Message> = {}): Message => ({ id, author, text: id, citations: [], options: [], ...more });
const online: State = { ...initialState, connection: "online" };
const after = (actions: readonly Action[], from: State = online): State => actions.reduce(reduce, from);

describe("what the visitor writes", () => {
  it("is shown at once, and is not repeated when it comes back", () => {
    const sending = after([{ type: "sending", id: "a", text: "Hi" }]);
    expect(sending.pending).toEqual([{ id: "a", text: "Hi", state: "sending" }]);
    const back = reduce(sending, { type: "message", message: message("m1", "customer", { clientId: "a" }) });
    expect([back.pending.length, back.messages.length]).toEqual([0, 1]);
  });

  it("is not shown again when it comes back before the server says that it was accepted", () => {
    const state = after([
      { type: "sending", id: "a", text: "Hi" },
      { type: "message", message: message("m1", "customer", { clientId: "a" }) },
      { type: "sent", id: "a" },
      // The answer to the request was lost, although it had arrived.
      { type: "failed", id: "a", text: "Hi", reason: "offline" },
    ]);
    expect(state.pending).toEqual([]);
  });

  it("keeps its place when it is tried again", () => {
    const state = after([
      { type: "failed", id: "a", text: "one", reason: "offline" },
      { type: "sending", id: "b", text: "two" },
      { type: "sending", id: "a", text: "one" },
    ]);
    expect(state.pending.map(({ id, state: is }) => [id, is])).toEqual([["a", "sending"], ["b", "sending"]]);
  });

  it("of another tab appears here", () => {
    expect(after([{ type: "message", message: message("m1", "customer", { clientId: "of-another-tab" }) }]).messages).toHaveLength(1);
  });
});

describe("the live answer", () => {
  it("grows, and the whole message replaces it", () => {
    const live = after([{ type: "delta", runId: "r1", text: "It costs " }, { type: "delta", runId: "r1", text: "$38" }]);
    expect(live.live).toEqual({ runId: "r1", text: "It costs $38" });
    const done = reduce(live, { type: "message", message: message("m1", "agent", { runId: "r1" }) });
    expect(done.live).toBeUndefined();
    // A piece that was late.
    expect(reduce(done, { type: "delta", runId: "r1", text: "!" }).live).toBeUndefined();
  });

  it("begins again when the server says so", () => {
    const state = after([
      { type: "delta", runId: "r1", text: "It cos" },
      { type: "restart", runId: "r1" },
      { type: "delta", runId: "r1", text: "It costs" },
    ]);
    expect(state.live?.text).toBe("It costs");
  });

  it("is forgotten when a person takes the conversation, and does not come back", () => {
    const state = after([
      { type: "delta", runId: "r1", text: "It cos" },
      { type: "status", status: "human" },
      { type: "delta", runId: "r1", text: "ts" },
    ]);
    expect(state.live).toBeUndefined();
  });

  it("stays while the visitor writes something else", () => {
    const state = after([{ type: "delta", runId: "r1", text: "It" }, { type: "message", message: message("m2", "customer") }]);
    expect(state.live?.text).toBe("It");
  });
});

describe("loading again", () => {
  it("does not repeat what is already here, and keeps what the server does not send anymore", () => {
    const state = after([
      { type: "loaded", status: "ai", messages: [message("m1", "customer"), message("m2", "agent")] },
      { type: "delta", runId: "r2", text: "half" },
      { type: "loaded", status: "ai", messages: [message("m2", "agent"), message("m3", "customer")] },
      { type: "message", message: message("m3", "customer") },
    ]);
    expect(state.messages.map(({ id }) => id)).toEqual(["m1", "m2", "m3"]);
    // The pieces come again from the beginning.
    expect(state.live).toBeUndefined();
  });

  it("removes from pending what had arrived", () => {
    const state = after([
      { type: "failed", id: "a", text: "Hi", reason: "offline" },
      { type: "failed", id: "b", text: "Bye", reason: "offline" },
      { type: "loaded", status: "ai", messages: [message("m1", "customer", { clientId: "a" })] },
    ]);
    expect(state.pending.map(({ id }) => id)).toEqual(["b"]);
  });
});

describe("buttons", () => {
  const asked = after([{ type: "loaded", status: "ai", messages: [message("m1", "agent", { options: ["Yes", "No"] })] }]);

  it("are only of the last message, and disappear with the first touch", () => {
    expect(currentOptions(asked)).toEqual(["Yes", "No"]);
    expect(currentOptions(reduce(asked, { type: "sending", id: "a", text: "Yes" }))).toEqual([]);
    expect(currentOptions(reduce(asked, { type: "message", message: message("m2", "customer", { text: "Yes" }) }))).toEqual([]);
    expect(currentOptions(reduce(asked, { type: "message", message: message("m2", "agent") }))).toEqual([]);
  });

  it("disappear when a person attends", () => {
    expect(currentOptions(reduce(asked, { type: "status", status: "human" }))).toEqual([]);
  });
});

describe("whether an answer is on its way", () => {
  const wrote: Action = { type: "sending", id: "a", text: "Hi" };
  it("says so from the question to the first word", () => {
    expect(isThinking(online)).toBe(false);
    expect(isThinking(after([wrote]))).toBe(true);
    expect(isThinking(after([wrote, { type: "message", message: message("m1", "customer", { clientId: "a" }) }]))).toBe(true);
    expect(isThinking(after([wrote, { type: "delta", runId: "r", text: "H" }]))).toBe(false);
  });

  it("does not say it with a person, without connection or when nothing was sent", () => {
    expect(isThinking(after([{ type: "status", status: "waiting_human" }, wrote]))).toBe(false);
    expect(isThinking(after([wrote, { type: "connection", connection: "offline" }]))).toBe(false);
    expect(isThinking(after([{ type: "failed", id: "a", text: "Hi", reason: "offline" }]))).toBe(false);
  });
});

it("a message after the end is another conversation, with the agent", () => {
  const ended = after([{ type: "message", message: message("m1", "staff") }, { type: "status", status: "closed" }]);
  expect(ended.status).toBe("closed");
  expect(reduce(ended, { type: "message", message: message("m1", "staff") }).status).toBe("closed");
  expect(reduce(ended, { type: "message", message: message("m2", "customer") }).status).toBe("ai");
});
