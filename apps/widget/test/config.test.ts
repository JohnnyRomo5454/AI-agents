import { describe, expect, it } from "vitest";
import { readConfig } from "../src/config.ts";
import { colorsFrom, contrast, readColor, SURFACE } from "../src/theme.ts";

function read(data: Record<string, string | undefined>, languages: string[] = ["en-US"]) {
  const warnings: string[] = [];
  const config = readConfig({ data, scriptUrl: "https://chat.bright-home.test/widget.js", pageUrl: "https://bright-home.test/prices", languages }, (message) => warnings.push(message));
  return { config, warnings };
}

describe("the attributes of the script", () => {
  it("needs only the key", () => {
    expect(read({ key: "wk.a.b" })).toEqual({
      warnings: [],
      config: { key: "wk.a.b", server: "https://chat.bright-home.test", title: undefined, color: "#0f5c4d", logo: undefined, position: "right", language: "en", greeting: undefined, theme: "auto", suggestions: [] },
    });
  });

  it("takes all of them", () => {
    const { config, warnings } = read({ key: "k", server: "https://other.test/a", title: " Bright Home ", color: "#abc", logo: "/logo.svg", position: "left", language: "es", greeting: "Hola", theme: "dark", suggestions: "Uno | Dos||Tres|Cuatro|Cinco" });
    expect(warnings).toEqual([]);
    expect(config).toEqual({ key: "k", server: "https://other.test", title: "Bright Home", color: "#abc", logo: "https://bright-home.test/logo.svg", position: "left", language: "es", greeting: "Hola", theme: "dark", suggestions: ["Uno", "Dos", "Tres", "Cuatro"] });
  });

  it.each([
    ["color", "red; background: url(https://other.test)"],
    ["logo", "javascript:alert(1)"],
    ["position", "middle"],
    ["language", "fr"],
    ["theme", "blue"],
    ["server", "ftp://other.test"],
  ])("does not use a wrong %s, says so, and shows the chat anyway", (name, value) => {
    const { config, warnings } = read({ key: "k", [name]: value });
    expect(config).toEqual(read({ key: "k" }).config);
    expect(warnings).toEqual([expect.stringContaining(`data-${name}=`)]);
  });

  it("shows nothing without a key", () => {
    expect(read({ key: " " })).toEqual({ config: undefined, warnings: [expect.stringContaining("data-key")] });
  });

  it.each([
    [["es-MX", "en"], "es"],
    [["fr-FR", "es-ES", "en"], "es"],
    [["", "en-GB"], "en"],
    [["fr", "de"], "en"],
  ])("with a page in %j it speaks %s", (languages, expected) => {
    expect(read({ key: "k" }, languages).config?.language).toBe(expected);
  });
});

describe("the color of the business", () => {
  it.each(["#0f5c4d", "#ffd400", "#ffffff", "#000000", "#777777", "#ff5a1f", "#00b3a4", "#8ab4f8"])("%s can be read in every mode", (color) => {
    for (const mode of ["light", "dark"] as const) {
      const { accent, onAccent, accentText } = colorsFrom(color, mode);
      expect(accent).toBe(color);
      expect(contrast(accent, onAccent)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(accentText, SURFACE[mode])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("reads three or six digits, and nothing else", () => {
    expect(readColor("#fff")).toEqual([255, 255, 255]);
    expect(readColor("0F5C4D")).toEqual([15, 92, 77]);
    for (const wrong of ["#ff", "#gggggg", "rgb(0,0,0)", "#ffff", ""]) expect(readColor(wrong)).toBeUndefined();
  });
});
