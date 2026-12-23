import { expect, it } from "vitest";

it("can be imported by its public name", async () => {
  await expect(import("@ai-agents/evals")).resolves.toBeDefined();
});
