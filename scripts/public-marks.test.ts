import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("..", import.meta.url);
/** Pictures and the lock of the dependencies have nothing that a person wrote. */
const NOT_TEXT = /\.(?:png|jpe?g|webp|gif|ico|pdf|docx|xlsx|woff2|wasm|mp3|wav)$|^package-lock\.json$|^scripts\/public-marks\.test\.ts$/;
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
  .split("\n")
  .filter((path) => path !== "" && !NOT_TEXT.test(path));

describe("what a visitor can read", () => {
  it("has no unfinished marks and no working notes", () => {
    expect(files).toContain("README.md");
    const unfinished = files.filter((path) => /\[VERIFICAR|\[(?:UPWORK|VIDEO)_LINK\]|coming soon|próximamente/i.test(readFileSync(new URL(path, root), "utf8")));
    expect(unfinished).toEqual([]);
    expect(files.filter((path) => /^(?:trabajo|venta)\/|(?:^|\/)CLAUDE\.md$/.test(path))).toEqual([]);
  });
});
