import { describe, expect, it } from "vitest";
import { PLATFORMS, voiceConfig } from "../demo/voice-config.ts";

const webhookUrl = "https://agents.example.test/voice";
const TOOLS = ["search_knowledge", "find_times", "book_visit", "confirm_action", "request_human", "report_emergency", "end_call"];

describe("the configuration to import in a voice platform", () => {
  it.each(PLATFORMS)("carries for %s the instructions, the greeting, every tool and the two people", async (platform) => {
    const text = JSON.stringify(await voiceConfig({ platform, webhookUrl }));
    expect(text).toContain("You are an AI assistant");
    expect(text).toContain("I'm the AI assistant.");
    for (const tool of TOOLS) expect(text).toContain(`"${tool}"`);
    expect(text).toContain("+15125550100");
    expect(text).toContain("+15125550142");
    expect(text).toContain(webhookUrl);
    // Written once, so it cannot say what day it is.
    expect(text).not.toContain("# Today");
  });

  it("gives no two tools of Retell the same name", async () => {
    const { llm } = (await voiceConfig({ platform: "retell", webhookUrl })) as { llm: { general_tools: { name: string }[] } };
    const names = llm.general_tools.map(({ name }) => name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("greets in Spanish when asked to", async () => {
    expect(JSON.stringify(await voiceConfig({ platform: "retell", webhookUrl, language: "es" }))).toContain("Soy el asistente de IA");
  });

  it.each(["http://agents.example.test/voice", "not an address", ""])("refuses the address %o", async (wrong) => {
    await expect(voiceConfig({ platform: "vapi", webhookUrl: wrong })).rejects.toMatchObject({ code: "invalid_input" });
  });
});
