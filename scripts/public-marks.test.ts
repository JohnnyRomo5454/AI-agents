import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("..", import.meta.url);
// The working notes in trabajo/ and CLAUDE.md are for whoever builds this, not for a client.
const documents = execFileSync("git", ["ls-files", "--", "*.md", ":!trabajo", ":!CLAUDE.md"], { cwd: root, encoding: "utf8" })
  .split("\n")
  .filter((path) => path !== "");

describe("public documents", () => {
  it("are found", () => {
    expect(documents).toContain("README.md");
    expect(documents).toContain("venta/propuestas.md");
  });

  it.each(documents)("%s has no unfinished marks", (path) => {
    const text = readFileSync(new URL(path, root), "utf8");
    expect(text).not.toMatch(/\[VERIFICAR|\[UPWORK_LINK\]|\[VIDEO_LINK\]|coming soon|próximamente/i);
  });
});
