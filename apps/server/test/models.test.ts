import { createLogger } from "@ai-agents/core";
import { describe, expect, it } from "vitest";
import { readConfig } from "../src/config.ts";
import { brightHome } from "../src/demo/bright-home.ts";
import { chooseModels } from "../src/models.ts";

const logger = createLogger({ level: "error", secrets: [], sink: () => undefined });
const choose = (env: Record<string, string>) => chooseModels(readConfig(env), brightHome, logger);

describe("which model answers", () => {
  it("is the fake one unless the environment asks for another", () => {
    const chosen = choose({});
    expect(chosen.model.name).toBe("mock");
    expect(chosen.expectedModel).toBe("mock-1");
    expect(chosen.reader).toBeUndefined();
  });

  it.each([
    ["claude", "ANTHROPIC_API_KEY", "claude-opus-5-6"],
    ["openai", "OPENAI_API_KEY", "gpt-6.2-sol"],
    ["gemini", "GEMINI_API_KEY", "gemini-3.8-flash"],
  ])("is %s with its key, and its price is known", (name, variable, expected) => {
    const chosen = choose({ MODEL_PROVIDER: name, [variable]: "test-key" });
    expect(chosen.model.name).toBe(name);
    expect(chosen.reader).toBe(chosen.model);
    expect(chosen.expectedModel).toBe(expected);
    expect(chosen.prices).toHaveProperty([expected]);
  });

  it("tries several in order", () => {
    const chosen = choose({ MODEL_PROVIDER: "claude, openai", ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "b" });
    expect(chosen.model.name).toBe("fallback");
    expect(chosen.expectedModel).toBe("claude-opus-5-6");
  });

  it("does not start with a provider without its key, an unknown one or the fake one mixed with a real one", () => {
    expect(() => readConfig({ MODEL_PROVIDER: "claude,openai", ANTHROPIC_API_KEY: "a" })).toThrow("OPENAI_API_KEY is missing");
    expect(() => readConfig({ MODEL_PROVIDER: "other" })).toThrow("MODEL_PROVIDER");
    expect(() => readConfig({ MODEL_PROVIDER: "mock,claude", ANTHROPIC_API_KEY: "a" })).toThrow("cannot mix");
  });
});
