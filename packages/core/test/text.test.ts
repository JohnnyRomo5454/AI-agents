import { describe, expect, it } from "vitest";
import { cleanText, detectLanguage, fold, phrasePattern, safeName } from "../src/index.ts";

describe("text", () => {
  it("folds accents, case and spaces", () => {
    expect(fold("¿Cuánto   CUESTA?")).toBe("¿cuanto cuesta?");
  });

  it("finds whole phrases only", () => {
    expect("vamos a la playa".search(phrasePattern("ya"))).toBe(-1);
    expect("ven ya!".search(phrasePattern("Ya"))).toBe(4);
  });

  it("removes characters that nobody can see", () => {
    expect(cleanText("  ignore\u200b\u202e this\u0000\n now ")).toBe("ignore this now");
  });

  it("repeats a typed name only when it is a name", () => {
    expect(["laura smith", "José", "O'Brien", "Ana-María"].map(safeName)).toEqual(["laura", "José", "O'Brien", "Ana-María"]);
    expect(["http://spam.test", "win@spam.test", "<b>", "", undefined, "x".repeat(31)].map(safeName)).toEqual(Array(6).fill(undefined));
  });

  it("detects the language, and keeps the previous one when there are no clues", () => {
    expect(detectLanguage("Hi, how much is it?")).toBe("en");
    expect(detectLanguage("Hola, ¿cuánto cuesta?")).toBe("es");
    expect(detectLanguage("Buenos días")).toBe("es");
    expect(detectLanguage("Call me tomorrow")).toBe("en");
    expect(detectLanguage("ok", "es")).toBe("es");
  });
});
