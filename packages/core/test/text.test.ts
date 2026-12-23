import { describe, expect, it } from "vitest";
import { cleanText, detectLanguage, fold, isOptOut, newText, phrasePattern, safeName } from "../src/index.ts";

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

describe("opt-out", () => {
  it("recognizes opt-outs, and does not confuse them with normal sentences", () => {
    for (const text of ["STOP", "Unsubscribe please", "Por favor no me escriban más", "baja", "Please stop.", "Quiero darme de baja", "dar de baja mi correo"]) {
      expect(isOptOut(text), text).toBe(true);
    }
    for (const text of ["Quiero dar de baja mi cita del martes", "Can you stop by tomorrow?", "Cancelar", "Sí, me interesa", "The roof will not stop leaking", ""]) {
      expect(isOptOut(text), text).toBe(false);
    }
  });

  it("reads only what the person typed now", () => {
    const quoted = "Yes please!\n\nOn Tue, Jan 6, 2026, Acme <hi@acme.test>\nwrote:\n> Click unsubscribe to leave";
    expect(newText(quoted)).toBe("Yes please!");
    expect(newText("Sí\r\n> Hola\r\nEl mar, 6 ene, Acme escribió:\r\n> baja")).toBe("Sí");
    expect(isOptOut(quoted)).toBe(false);
  });

  it("finds a STOP on top of the history or of a phone signature", () => {
    for (const text of ["STOP\n\nOn Tue, Jan 6, Acme wrote:\n> Hi", "Stop\n\nSent from my iPhone", "baja\n-----Original Message-----\nHola"]) {
      expect(isOptOut(text), text).toBe(true);
    }
  });

  it("gives the same answer when it is asked twice", () => {
    expect([isOptOut("dar de baja"), isOptOut("dar de baja")]).toEqual([true, true]);
  });
});
