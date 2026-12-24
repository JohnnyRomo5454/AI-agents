import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, onTestFinished } from "vitest";
import { fileSink } from "../src/index.ts";
import { documentSinkContract } from "../src/testing/index.ts";

describe.each(["csv", "json"] as const)("a folder of %s files as a destination", (format) => {
  it.each(documentSinkContract)("$name", async ({ check }) => {
    const folder = await mkdtemp(join(tmpdir(), "sink-"));
    onTestFinished(() => rm(folder, { recursive: true, force: true }));
    await check({ sink: fileSink(folder, format), copies: async () => (await readdir(folder, { recursive: true })).filter((path) => path.endsWith(`.${format}`)).length });
  });
});
