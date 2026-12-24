import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProcessedDocument } from "@ai-agents/contracts";
import { describe, expect, it, onTestFinished } from "vitest";
import { fileSink } from "../src/index.ts";
import { documentSinkContract } from "../src/testing/index.ts";

describe.each(["csv", "json"] as const)("a folder of %s files as a destination", (format) => {
  it.each(documentSinkContract)("$name", async ({ check }) => {
    const folder = await mkdtemp(join(tmpdir(), "sink-"));
    onTestFinished(() => rm(folder, { recursive: true, force: true }));
    await check({ sink: fileSink(folder, format), copies: async () => (await readdir(folder, { recursive: true })).filter((path) => path.endsWith(`.${format}`)).length });
  });
});

describe("a file that cannot be written", () => {
  it("leaves nothing behind to fill the disk, and says so without the details of the machine", async () => {
    const folder = await mkdtemp(join(tmpdir(), "sink-"));
    onTestFinished(() => rm(folder, { recursive: true, force: true }));
    // Something is where the file goes: the last step of the writing fails.
    await mkdir(join(folder, "acme", "doc-1.json", "taken"), { recursive: true });
    const document = { id: "doc-1", fileName: "a.pdf", type: "invoice", status: "approved", fields: {}, createdAt: "2026-07-20T00:00:00.000Z" } as unknown as ProcessedDocument;
    const failed = fileSink(folder, "json").export(document, "acme/doc-1");
    await expect(failed).rejects.toMatchObject({ code: "unavailable", message: "The file could not be written" });
    expect((await readdir(join(folder, "acme"))).filter((name) => name.endsWith(".part"))).toEqual([]);
  });
});
