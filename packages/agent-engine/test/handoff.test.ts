import type { ModelMessage } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { asksForPerson, readReply, sensitiveTopic } from "../src/index.ts";
import { call, handoffOf, play, setup } from "./helpers.ts";

const search = { calls: [call("search_docs", { query: "x" })] };

describe("passing to a person", () => {
  it("works when the customer asks, without the model", async () => {
    const { engine, input, model } = setup([]);
    const { result, events } = await play(engine.run(input("Quiero hablar con una persona, por favor")));
    expect(result).toMatchObject({ stop: "handed_off", text: "Una persona te escribirá por aquí.", costUsd: 0 });
    expect(handoffOf(events)).toMatchObject({ reason: "customer_asked" });
    expect(model.requests).toHaveLength(0);
  });

  it("works when the model asks, and tells the person what is wanted, done and missing", async () => {
    const { engine, input } = setup([
      { calls: [call("save_note", { text: "a" }), call("request_human", { reason: "upset_customer", summary: "Her visit was missed twice" })] },
    ]);
    const { events, messages } = await play(engine.run(input("This is terrible")));
    expect(handoffOf(events)).toEqual({
      type: "handoff",
      reason: "upset_customer",
      summary: "Wants: Her visit was missed twice\nDone: save_note\nMissing: an answer",
    });
    expect(messages.at(-1)).toMatchObject({ role: "assistant", text: "A person will write to you here." });
  });

  it("tells the person what was done earlier in the conversation, and nothing of another one", async () => {
    const { engine, input } = setup([{ calls: [call("book_visit", { time: "15:00" })] }, { text: "Booked." }]);
    const first = await play(engine.run(input("Book it")));
    await play(engine.run(input("yes", { runId: "run_2", history: first.messages })));
    const ask = async (conversationId: string) =>
      handoffOf((await play(engine.run(input("Can I talk to a person?", { runId: "run_3", conversationId })))).events)?.summary;
    expect(await ask("conv_1")).toContain("Done: Book 15:00 for Laura");
    expect(await ask("conv_2")).toContain("Done: nothing");
  });

  it("works even when the model asks badly", async () => {
    for (const bad of [{}, null, "help", { reason: "nonsense", summary: 5 }]) {
      const { engine, input } = setup([{ calls: [call("request_human", bad)] }]);
      expect(handoffOf((await play(engine.run(input("My tap is broken")))).events)?.summary).toContain("Wants: My tap is broken");
    }
  });

  it("happens by code with the sensitive topics of the blueprint", async () => {
    const { engine, input, model } = setup([]);
    expect(handoffOf((await play(engine.run(input("I will take legal action")))).events)?.reason).toBe("sensitive_topic");
    expect(model.requests).toHaveLength(0);
  });

  it("happens after too many answers in a row without support", async () => {
    const { engine, input } = setup([search, { text: "I don't know." }, search, { text: "I don't know that either." }]);
    const first = await play(engine.run(input("Do you paint?")));
    expect(first.result.stop).toBe("completed");
    const second = await play(engine.run(input("And roofs?", { runId: "run_2", history: first.messages })));
    expect(handoffOf(second.events)?.reason).toBe("not_in_knowledge");
    expect(second.result.text).toBe("I don't know that either.\n\nA person will write to you here.");
  });

  it("an answer with support breaks the row, and small talk does not count", async () => {
    const unanswered: ModelMessage[] = [
      { role: "user", parts: [{ type: "text", text: "Do you paint?" }] },
      { role: "assistant", text: "", toolCalls: [{ id: "s", name: "search_docs", input: { query: "paint" } }] },
      { role: "tool", results: [{ callId: "s", ok: true, content: '{"answerable":false,"hits":[]}' }] },
      { role: "assistant", text: "I don't know.", toolCalls: [] },
    ];
    const twice = [...unanswered, ...structuredClone(unanswered)];
    const talk = setup([{ text: "You are welcome." }]);
    expect((await play(talk.engine.run(talk.input("Thanks anyway", { history: twice })))).result.stop).toBe("completed");

    const found = setup([search, { text: "It costs $120." }], {
      tools: { search_docs: { run: async () => ({ answerable: true, hits: [{ number: 1, text: "$120" }] }) } },
    });
    const { result } = await play(found.engine.run(found.input("Price?", { history: unanswered })));
    expect(result).toMatchObject({ stop: "completed" });
  });
});

describe("asksForPerson", () => {
  it.each([
    "Can I talk to a real person?",
    "speak with someone from your team",
    "HUMAN",
    "agent please",
    "I want a human",
    "connect me to an agent",
    "I don't want a robot, I want a person",
    "Quiero hablar con alguien",
    "¿Me pasas con... ? pásame con el encargado",
    "necesito un asesor",
    "Que me atienda una persona",
    "No quiero hablar con una máquina, quiero una persona",
  ])("yes: %s", (text) => expect(asksForPerson(text)).toBe(true));

  it.each([
    "I need a person to clean my house",
    "Necesito una persona que limpie mi casa",
    "Can I talk to you about the agent fee?",
    "I don't want to talk to a person",
    "How many people come?",
    "The person who came yesterday was great",
    "quiero hablar con mi esposa antes",
    "",
  ])("no: %s", (text) => expect(asksForPerson(text)).toBe(false));
});

describe("sensitiveTopic", () => {
  const topics = ["legal", "refund over $500", "reembolso de más de 500"];
  it.each([
    ["Is this LEGAL?", "legal"],
    ["I want a refund of $1,200", "refund over $500"],
    ["two refunds, 501 in total", "refund over $500"],
    ["Quiero un reembolso de 1.200 pesos", "reembolso de más de 500"],
    ["I want a refund of $500", undefined],
    ["I want a refund", undefined],
    ["I paid 900 for the visit", undefined],
    ["illegally parked", undefined],
  ])("%s", (text, topic) => expect(sensitiveTopic(text, topics)).toBe(topic));
});

describe("readReply", () => {
  it.each([
    ["yes", "yes"],
    ["Yes please!", "yes"],
    ["sí dale", "yes"],
    ["Sí, está bien, gracias", "yes"],
    ["go ahead", "yes"],
    ["sip ✅", "yes"],
    ["Y", "yes"],
    ["no", "no"],
    ["nope, thanks", "no"],
    ["Ahora no", "no"],
    ["👎", "no"],
    ["please don't", "no"],
    ["ok but change the time", "other"],
    ["yes please cancel", "other"],
    ["Sí, pero a las 5", "other"],
    ["si puedes a las 5", "other"],
    ["yes for two people", "other"],
    ["ok 👎", "other"],
    ["sí y no", "other"],
    ["ok?", "other"],
    ["¿sí", "other"],
    ["no problem", "other"],
    ["thanks", "other"],
    ["yesterday", "other"],
    ["don't do it yes", "other"],
    ["", "other"],
    ["...", "other"],
    // As people say it on the phone.
    ["Yes, I do.", "yes"],
    ["I do", "yes"],
    ["Yes it is, thank you", "yes"],
    ["Mm-hmm.", "yes"],
    ["Mhmm", "yes"],
    ["Uh-huh, yes", "yes"],
    ["Um, yes ma'am", "yes"],
    ["Yes, please go ahead and book it", "yes"],
    ["That is correct", "yes"],
    ["Sí, lo confirmo.", "yes"],
    ["Ajá", "yes"],
    ["Bueno, sí", "yes"],
    ["Pues sí, ándale", "yes"],
    ["Órale, gracias", "yes"],
    ["Eh... sí, está correcto", "yes"],
    ["Sí, señorita", "yes"],
    ["Exacto, eso es", "yes"],
    ["Ok, sí, me sirve", "yes"],
    ["Sí, resérvala por favor", "yes"],
    ["Uh-uh", "no"],
    ["Mm, no", "no"],
    ["I do not", "other"],
    ["Yes, I do not want it", "other"],
    ["It is not right", "other"],
    ["No está bien", "other"],
    ["No me sirve", "other"],
    ["Todavía no", "other"],
    ["Sí, no, espera", "other"],
    ["Bueno...", "other"],
    ["Hmm", "other"],
    ["No sé", "other"],
    ["Déjame ver", "other"],
    ["Hold on", "other"],
    // A name that was heard wrong is corrected, and not accepted.
    ["Simón", "other"],
    ["Sí, soy Laura", "other"],
    ["It is Laura", "other"],
    ["Sí, y una limpieza más", "other"],
    ["Yes, and tell me your prices", "other"],
    ["Eso no es", "other"],
    ["Yes, I do want to change it", "other"],
  ] as const)("%j is %s", (text, meaning) => expect(readReply(text)).toBe(meaning));
});
