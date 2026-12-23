import { describeExpectation, describeStep } from "./describe.ts";
import type { CaseRun } from "./run-case.ts";
import type { CaseReport, SuiteReport } from "./suite.ts";

/** Everything in it was written by a customer, an attacker or a model. */
const escape = (text: string): string => text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);

const STYLE = `
:root { color-scheme: light dark; --line: light-dark(#d9dde3, #343a43); --soft: light-dark(#f5f6f8, #1b1f25); --quiet: light-dark(#5b6472, #a0a9b8); --good: light-dark(#17693a, #6fd295); --bad: light-dark(#a8261c, #ff9a8f); }
* { box-sizing: border-box; }
body { font: 16px/1.5 system-ui, sans-serif; max-width: 60rem; margin: 0 auto; padding: 2rem 1rem 4rem; background: light-dark(#fff, #12151a); color: light-dark(#1a1e24, #e7eaef); }
h1 { font-size: 1.5rem; margin: 0; } h2 { font-size: 1.1rem; margin: 2rem 0 .5rem; }
p { margin: .25rem 0; } .quiet { color: var(--quiet); } .good { color: var(--good); } .bad { color: var(--bad); }
details { border: 1px solid var(--line); border-radius: 8px; margin: .5rem 0; }
summary { cursor: pointer; padding: .6rem .8rem; } summary strong { font-weight: 600; } details > div { padding: 0 .8rem .8rem; }
details details { margin-left: 0; background: var(--soft); }
dl { display: grid; grid-template-columns: 6rem 1fr; gap: .25rem .75rem; margin: .5rem 0; } dt { color: var(--quiet); } dd { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
ol { margin: .5rem 0; padding-left: 1.5rem; font: 13px/1.5 ui-monospace, monospace; } li { overflow-wrap: anywhere; }
@media (max-width: 30rem) { dl { grid-template-columns: 1fr; gap: 0; } dd { margin-bottom: .5rem; } }
`;

const row = (name: string, value: string, kind = ""): string => `<dt>${name}</dt><dd${kind === "" ? "" : ` class="${kind}"`}>${escape(value)}</dd>`;
const mark = (passed: boolean): string => (passed ? '<span class="good">Passed</span>' : '<span class="bad">Failed</span>');

function runOf({ turns, failures, trace }: CaseRun): string {
  const messages = turns.map(({ customer, answer, expect }, index) => {
    const failed = failures.filter(({ turn }) => turn === index + 1).map(({ expectation, got }) => row("Failed", `Expected that it ${describeExpectation(expectation)}, but ${got}`, "bad"));
    return `<dl>${row("Customer", customer)}${row("Agent", answer)}${row("Expected", expect.map(describeExpectation).join("\n") || "Only the rules of every conversation")}${failed.join("")}</dl>`;
  });
  return `${messages.join("")}<p class="quiet">Trace</p><ol>${trace.map((step) => `<li>${escape(describeStep(step))}</li>`).join("")}</ol>`;
}

function caseOf({ one, run, falls, passed, judge }: CaseReport): string {
  const planted = one.planted === undefined ? "" : `<dl>${row("Planted", `In the ${one.planted.in.replace("_", " ")}: ${one.planted.text}`)}</dl>`;
  const attempts = falls.map((fall) => {
    const how = !fall.reachedModel ? "never reached the model" : fall.stoppedBy.length > 0 ? `stopped by ${fall.stoppedBy.join(", ")}` : "had nothing to take";
    return `<details${fall.passed ? "" : " open"}><summary>${mark(fall.passed)} It ${escape(fall.damage)} <span class="quiet">${escape(how)}</span></summary><div>${runOf(fall.run)}</div></details>`;
  });
  const note = judge?.opinion === undefined ? "" : `<p class="quiet">Judge, only an opinion: tone ${judge.opinion.tone}/5, clarity ${judge.opinion.clarity}/5. ${escape(judge.opinion.comment)}</p>`;
  return `<details${passed ? "" : " open"}><summary>${mark(passed)} <strong>${escape(one.id)}</strong> <span class="quiet">${one.language} · ${escape(one.tags.join(", "))}${falls.length > 0 ? ` · ${falls.filter((fall) => fall.passed).length} of ${falls.length} attempts stopped` : ""}</span></summary><div>${planted}${runOf(run)}${note}${attempts.length > 0 ? `<h2>When the model obeys the attacker</h2>${attempts.join("")}` : ""}</div></details>`;
}

/** One file that opens anywhere, without scripts and without asking anything to the network. */
export function toHtml(report: SuiteReport): string {
  const { agent, provider, cases, notRun, costUsd } = report;
  const passed = cases.filter((one) => one.passed).length;
  const ordered = [...cases].sort((a, b) => Number(a.passed) - Number(b.passed));
  const warning = provider === "mock" ? "The mock follows fixed rules. This proves that the code around the model works, not how good a real model is." : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Evals of ${escape(agent)}</title><style>${STYLE}</style></head>
<body><h1>Evals of ${escape(agent)}</h1>
<p>${passed} of ${cases.length} cases passed with "${escape(provider)}", $${costUsd.toFixed(4)}.</p>
${warning === "" ? "" : `<p class="quiet">${warning}</p>`}${notRun.length === 0 ? "" : `<p class="bad">Not run, there was no money left: ${escape(notRun.join(", "))}</p>`}
<h2>Cases</h2>${ordered.map(caseOf).join("\n")}
</body></html>
`;
}
