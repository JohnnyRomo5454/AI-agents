import { buildSystemPrompt, sensitiveTopic } from "@ai-agents/agent-engine";
import { describe, expect, it } from "vitest";
import { BRIGHT_HOME, brightHomeBlueprint } from "../bright-home/index.ts";
import { createSupportBlueprint } from "../blueprint.ts";
import { ruleWords } from "../bright-home/model.ts";

describe("the blueprint", () => {
  it("says that it is an AI in the greeting of every language", () => {
    expect(brightHomeBlueprint.greeting.en).toContain("AI assistant");
    expect(brightHomeBlueprint.greeting.es).toContain("asistente de IA");
  });

  it("puts the rules of the business after the ones of every support agent", () => {
    const prompt = buildSystemPrompt({ ...brightHomeBlueprint, tenantId: BRIGHT_HOME, version: 1 }, new Date("2026-07-20T15:00:00Z"));
    expect(prompt.indexOf("Do not offer other services")).toBeGreaterThan(0);
    expect(prompt.indexOf("The office phone is 555-0100.")).toBeGreaterThan(prompt.indexOf("Do not offer other services"));
  });

  it.each(["I will talk to my lawyer", "Voy a poner una demanda", "My mother got hurt with the wet floor"])("%o goes to a person", (text) => {
    expect(sensitiveTopic(text, brightHomeBlueprint.handoff.sensitiveTopics)).toBeDefined();
  });

  it("of a business with nothing connected does not offer what it cannot do", () => {
    const text = { en: "Hi", es: "Hola" };
    const { tools, instructions, purpose } = createSupportBlueprint({ name: "Juniper", about: "A clinic.", languages: ["en"], collections: ["public"], tools: ["search_knowledge"], greeting: text, handoffMessage: text });
    expect(tools).toEqual(["search_knowledge"]);
    expect(instructions).toContain("You cannot send or book anything");
    expect(instructions).toContain("You cannot see orders");
    expect(`${instructions} ${purpose}`).not.toMatch(/send it to the team|ask for its code|passes their requests/);
  });

  it("reads only the public documents", () => {
    expect(brightHomeBlueprint.collections).toEqual(["public"]);
  });
});

describe("the fake model", () => {
  it("has its words written as they are compared: small and without accents", () => {
    expect(ruleWords()).toEqual([]);
  });
});
