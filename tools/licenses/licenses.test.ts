/*
 * What is installed with this project can be used in a business that does not publish its code. The licenses are
 * the ones that npm wrote in the lock file.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** They only ask to keep their notice. OFL-1.1 is the one of the font of the panel, which is shipped as it is. */
const SHIPPED = new Set(["0BSD", "Apache-2.0", "BlueOak-1.0.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "MIT", "OFL-1.1", "Unlicense"]);
/** Also these, for what only builds and tests: MPL-2.0 asks to publish the changes made to its own files. */
const TOOLS = new Set([...SHIPPED, "MPL-2.0"]);

interface Entry {
  license?: string;
  dev?: boolean;
  link?: boolean;
}

const { packages } = JSON.parse(readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8")) as { packages: Record<string, Entry> };
const installed = Object.entries(packages).filter(([path, entry]) => path.includes("node_modules/") && entry.link !== true);

describe("the licenses of the dependencies", () => {
  it("lets the program be used and shipped without publishing its code", () => {
    expect(installed.length).toBeGreaterThan(100);
    const wrong = installed
      .filter(([, { license = "none", dev = false }]) => !(dev ? TOOLS : SHIPPED).has(license))
      .map(([path, { license = "none" }]) => `${path.split("node_modules/").pop() ?? path}: ${license}`);
    expect(wrong).toEqual([]);
  });
});
