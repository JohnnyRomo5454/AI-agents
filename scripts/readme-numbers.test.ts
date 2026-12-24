/** The numbers of the main README, against what the repository has. The evals and the scores check the results. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const cases = (...files: string[]): number => files.reduce((total, file) => total + (read(file).match(/^- id:/gm)?.length ?? 0), 0);

it("the README gives the numbers that the repository has", () => {
  const readme = read("README.md");
  const attacks = cases("packages/evals/attacks/en.yaml", "packages/evals/attacks/es.yaml");
  const support = attacks + cases(...["actions", "answers", "unknown"].map((name) => `agents/support/evals/${name}.yaml`));
  const receptionist = attacks + cases(...["booking", "calls", "visits"].map((name) => `agents/receptionist/evals/${name}.yaml`));

  expect(readme).toContain(`| ${support} of ${support} |`);
  expect(readme).toContain(`| ${receptionist} of ${receptionist} |`);
  expect(readme).toContain(`| ${attacks} |`);
});
