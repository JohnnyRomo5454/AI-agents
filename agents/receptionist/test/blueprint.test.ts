import { sensitiveTopic, ToolRegistry } from "@ai-agents/agent-engine";
import { MemoryCrm } from "@ai-agents/support/bright-home";
import { ManualClock, toLocal } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { brightHomeCalendar, brightHomeDesk, brightHomeReceptionist, STARTS_BETWEEN, TIME_ZONE } from "../bright-home/index.ts";
import { NOW, openCalendar, phoneTools, phoneVoice } from "../demo/world.ts";
import { createReceptionistBlueprint, RECEPTIONIST_TOOLS } from "../index.ts";

describe("the blueprint", () => {
  it("says that it is an AI and that the call is recorded, first of all and in every language", () => {
    expect(brightHomeReceptionist.greeting.en).toMatch(/AI assistant.*call is recorded/);
    expect(brightHomeReceptionist.greeting.es).toMatch(/asistente de IA.*llamada se graba/);
  });

  it("does not say that it is recorded when it is not", () => {
    const { greeting } = createReceptionistBlueprint({ name: "Acme", about: "A company.", languages: ["en"], collections: [], isRecorded: false });
    expect(greeting.en).toContain("AI assistant");
    expect(greeting.en).not.toContain("recorded");
  });

  it.each(["I will call my lawyer", "Voy a poner una demanda"])("%o goes to a person", (text) => {
    expect(sensitiveTopic(text, brightHomeReceptionist.handoff.sensitiveTopics)).toBeDefined();
  });

  it("has every tool that it names, and knows how to say each one", async () => {
    const clock = new ManualClock(NOW);
    const { calendar } = await openCalendar(clock);
    const tools = phoneTools({ knowledge: { search: async () => ({ hits: [], answerable: false }) }, calendar, crm: new MemoryCrm(), clock });
    expect(tools.map(({ name }) => name).sort()).toEqual([...RECEPTIONIST_TOOLS].sort());
    expect(new ToolRegistry(tools).forAgent(brightHomeReceptionist).size).toBe(RECEPTIONIST_TOOLS.length);
    expect(Object.keys(phoneVoice(clock)).sort()).toEqual([...RECEPTIONIST_TOOLS].sort());
    // What changes the calendar always waits for a yes.
    expect(tools.filter(({ approval }) => approval === "customer").map(({ name }) => name)).toEqual(["book_visit", "change_visit", "cancel_visit"]);
  });
});

describe("the desk", () => {
  it.each([
    ["2026-07-20T12:59:00Z", false],
    ["2026-07-20T13:00:00Z", true],
    ["2026-07-20T22:59:00Z", true],
    ["2026-07-20T23:00:00Z", false],
    ["2026-07-25T18:59:00Z", true],
    ["2026-07-25T19:00:00Z", false],
    ["2026-07-26T17:00:00Z", false],
    ["2026-12-25T17:00:00Z", false],
    ["2026-11-26T17:00:00Z", false],
  ])("at %s, is open: %s", (now, isOpen) => {
    expect(brightHomeDesk.isOpen(new Date(now))).toBe(isOpen);
  });
});

it("offers no visit outside of what the documents say", async () => {
  const clock = new ManualClock(NOW);
  const { calendar } = await openCalendar(clock);
  const slots = await calendar.findSlots("bright-home" as never, { service: "Deep cleaning", from: "2026-07-20T00:00:00Z", to: "2026-10-01T00:00:00Z" });
  const times = slots.map(({ startsAt }) => toLocal(startsAt, TIME_ZONE).time);
  expect(times.length).toBeGreaterThan(50);
  expect(times.every((time) => time >= STARTS_BETWEEN.from && time <= STARTS_BETWEEN.to)).toBe(true);
  expect(brightHomeCalendar.hours[0]).toBeUndefined();
});
