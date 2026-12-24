import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";
import { anchorsOf, checkDocs } from "./check-docs.ts";

/** A small repository with these files. */
function repository(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "docs-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const all = { "package.json": JSON.stringify({ name: "root", scripts: { check: "true" } }), ...files };
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const appPackage = JSON.stringify({ name: "@x/app", scripts: { start: "true", demo: "true" } });

describe("the documents of this repository", () => {
  it("have no broken link and no command that does not exist", () => {
    const { documents, problems } = checkDocs(resolve(fileURLToPath(import.meta.url), "../.."));
    expect(problems).toEqual([]);
    expect(documents).toBeGreaterThan(20);
  });
});

describe("the check finds", () => {
  it.each([
    ["a file that is not there", "[a](docs/no.md)", /no such file/],
    ["a title that is not there", "[a](docs/yes.md#other)", /no such title/],
    ["a title of the same page that is not there", "# One\n[a](#two)", /no such title/],
    ["a full address of this repository to nothing", "[a](https://github.com/JohnnyRomo5454/AI-agents/blob/main/no.ts)", /no such file/],
    ["a picture that is not there", '<img src="docs/no.png" alt="">', /no such file/],
    ["a link whose address is at the end of the page", "[a][one]\n\n[one]: docs/no.md", /no such file/],
    ["a script that is not there", "```bash\nnpm ci && npm run missing\n```", /no script missing/],
    ["a script of a workspace that is not there", "Run `npm run missing --workspace @x/app`.", /no script missing in @x\/app/],
    ["a workspace that is not there", "```bash\nnpm start --workspace @x/none\n```", /no script start in @x\/none/],
    ["a script of a workspace that is not there, written with =", "Run `npm run missing --workspace=@x/app`.", /no script missing in @x\/app/],
    ["a command in the steps of a list", "1. Then\n\n   ```bash\n   npm run missing\n   ```", /no script missing/],
    ["an address that nothing can open", "[a](docs/100%.md)", /not of an address/],
    ["a program that is not there", "```sh\nPORT=1 node apps/app/no.ts # the server\n```", /there is no apps\/app\/no\.ts/],
  ])("%s", (_, markdown, problem) => {
    const root = repository({ "README.md": markdown, "docs/yes.md": "# Yes\n", "apps/app/package.json": appPackage });
    expect(checkDocs(root).problems).toEqual([expect.stringMatching(problem) as string]);
  });

  it("and says nothing about what is right, nor about other sites", () => {
    const markdown = [
      "# A title: with `code`, and ¿signs?",
      "# A title: with `code`, and ¿signs?",
      "[a](#a-title-with-code-and-signs-1) [b](docs/yes.md#yes) [c](https://example.test/x) [d](mailto:a@example.test) [e]([A_LINK])",
      "```bash\nnpm run check\nnpm run demo --workspace @x/app -- my-folder\nnpm run demo --workspace=@x/app\nnpm run demo -w @x/app\nnode apps/app/main.ts\ncurl https://example.test\n```",
      "```bash\nnpm run new:agent front-desk\nnpm run check\nnpm run demo --workspace @ai-agents/front-desk\n```",
      "```ts\nconst a = '[x](nowhere.md)'; // npm run nothing\n```",
    ].join("\n\n");
    const root = repository({ "README.md": markdown, "docs/yes.md": "# Yes\n", "apps/app/package.json": appPackage, "apps/app/main.ts": "", "package.json": JSON.stringify({ name: "root", scripts: { check: "true", "new:agent": "true" } }) });
    expect(checkDocs(root).problems).toEqual([]);
  });

  it("writes the addresses of titles as GitHub does", () => {
    expect([...anchorsOf("## What it does, and what it does not\n## ¿Cuánto cuesta?\n### [Link](a.md) here\n```\n# not a title\n```")]).toEqual([
      "what-it-does-and-what-it-does-not",
      "cuánto-cuesta",
      "link-here",
    ]);
  });
});
