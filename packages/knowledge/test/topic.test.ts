import { describe, expect, it } from "vitest";
import { topicOf } from "../src/index.ts";

describe("what a question is about", () => {
  it.each([
    ["Do you clean gutters?", "gutters cleaning?"],
    ["Do you repair swimming pools?", "Can you repair a swimming pool?"],
    ["¿Limpian canaletas?", "limpian las canaletas, por favor"],
  ])("is the same for %s and %s", (first, second) => {
    expect(topicOf(first)).toBe(topicOf(second));
  });

  it("is not the same for different things, and is never empty", () => {
    expect(topicOf("Do you sell paint?")).not.toBe(topicOf("Do you sell glass?"));
    expect(topicOf("How much is it?")).not.toBe("");
    expect(topicOf("glass")).toBe("glass");
  });
});
