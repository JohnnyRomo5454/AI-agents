/**
 * Asks the questions of `scenarios/bright-home` and counts how many times the search is right.
 *
 *   npm run knowledge:score                  compares with the baseline, and fails when something got worse
 *   npm run knowledge:score -- --save        writes the new baseline
 *   npm run knowledge:score -- --calibrate   measures the numbers of `search-tuning.json` for this model
 *
 * With SCENARIO=other-folder, it does it with the documents and the questions of `scenarios/other-folder`.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { argv, exit } from "node:process";
import type { SearchResult } from "@ai-agents/contracts";
import { fold } from "@ai-agents/core";
import { z } from "zod";
import { toResult, type Candidate, type SearchTuning } from "../src/index.ts";
import { COLLECTIONS, embeddings, HOME, openBrightHome, questions, SCENARIO, tunings, type Question } from "./scenario.ts";

const BASELINE = new URL("baseline.json", HOME);
const TUNING = new URL("search-tuning.json", HOME);
const LIMIT = 6;

interface Asked {
  question: Question;
  candidates: readonly Candidate[];
}

const has = (text: string, { expect = [] }: Question): boolean => expect.every((part) => fold(text).includes(fold(part)));

/** The right document is not enough: the fragment has to have the answer. */
const isRight = (question: Question, { title, text }: { title: string; text: string }): boolean => question.documents.includes(title) && has(text, question);

const CHECKS = {
  first: "The first fragment has the answer",
  topThree: "The answer is in the first three",
  quoted: "The quote of the first one has the answer",
  admitted: 'No answer in the documents, and it says "I don\'t know"',
} as const;
type Check = keyof typeof CHECKS;

/** What this question passes and fails. */
function check(question: Question, { hits, answerable }: SearchResult): Partial<Record<Check, boolean>> {
  if (question.documents.length === 0) return { admitted: !answerable };
  const right = hits.map(({ chunk, citation }) => isRight(question, { title: citation.title, text: chunk.text }));
  const quote = hits[0]?.citation.quote ?? "";
  return { first: right[0] ?? false, topThree: right.slice(0, 3).includes(true), quoted: (right[0] ?? false) && has(quote, question) };
}

const ask = ({ question, candidates }: Asked, tuning: SearchTuning): Partial<Record<Check, boolean>> =>
  check(question, toResult(candidates, { tuning, limit: LIMIT }));

// ---------------------------------------------------------------- calibration

const median = (values: readonly number[]): number => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const round = (value: number): number => Math.round(value * 100) / 100;

/** Answering what is not in the documents is as bad as not answering what is, however many questions of each there are. */
function success(asked: readonly Asked[], tuning: SearchTuning): number {
  const [known, unknown] = [asked.filter(({ question }) => question.documents.length > 0), asked.filter(({ question }) => question.documents.length === 0)];
  const share = (group: readonly Asked[], name: Check): number => (group.length === 0 ? 1 : group.filter((one) => ask(one, tuning)[name] === true).length / group.length);
  return (share(known, "topThree") + share(unknown, "admitted")) / 2;
}

/** The scale comes from the similarities, and the other two numbers, from trying all of them. */
function calibrate(asked: readonly Asked[]): SearchTuning {
  const similarities = asked
    .filter(({ question }) => question.documents.length > 0)
    .flatMap(({ question, candidates }) => candidates.map(({ match: { title, chunk, similarity } }) => ({ similarity, isRight: isRight(question, { title, text: chunk.text }) })));
  const of = (right: boolean): number[] => similarities.filter((one) => one.isRight === right).map(({ similarity }) => similarity);
  const scale = { unrelated: round(median(of(false))), related: round(median(of(true))) };

  let best = { value: -1, vectorWeight: 0, thresholds: [0] };
  for (const vectorWeight of [0.3, 0.4, 0.5, 0.6, 0.7]) {
    for (let percent = 10; percent <= 90; percent++) {
      const threshold = percent / 100;
      const value = success(asked, { ...scale, vectorWeight, threshold });
      if (value > best.value) best = { value, vectorWeight, thresholds: [threshold] };
      else if (value === best.value && vectorWeight === best.vectorWeight) best.thresholds.push(threshold);
    }
  }
  // The middle of the ones that work the same is the least likely to fail with other questions.
  return { ...scale, vectorWeight: best.vectorWeight, threshold: median(best.thresholds) };
}

/** Numbers chosen with these questions work well with these questions. This asks each fifth with the numbers of the other four. */
function crossValidate(asked: readonly Asked[]): number {
  const FOLDS = 5;
  const groups = [asked.filter(({ question }) => question.documents.length > 0), asked.filter(({ question }) => question.documents.length === 0)];
  const values = Array.from({ length: FOLDS }, (_, fold) => {
    const part = (isTest: boolean): Asked[] => groups.flatMap((group) => group.filter((_one, index) => (index % FOLDS === fold) === isTest));
    return success(part(true), calibrate(part(false)));
  });
  return values.reduce((total, value) => total + value, 0) / FOLDS;
}

// ---------------------------------------------------------------- report

const baselineSchema = z.strictObject({
  about: z.string(),
  model: z.string(),
  passed: z.strictObject({ first: z.int(), topThree: z.int(), quoted: z.int(), admitted: z.int() }),
  failed: z.partialRecord(z.enum(["first", "topThree", "quoted", "admitted"]), z.array(z.string())),
});
type Baseline = z.infer<typeof baselineSchema>;
const NAMES = Object.keys(CHECKS) as Check[];

const percent = (value: number): string => `${Math.round(value * 100)}%`;

async function main(): Promise<number> {
  const { model } = embeddings;
  const isCalibrating = argv.includes("--calibrate");
  const tuning = tunings[model] ?? (isCalibrating ? { unrelated: 0, related: 1, vectorWeight: 0.5, threshold: 0 } : undefined);
  if (tuning === undefined) throw new Error(`Run it first with --calibrate: there are no numbers for the model ${model}`);
  const { db, knowledge, tenantId } = await openBrightHome({ tunings: { [model]: tuning } });
  const asked: Asked[] = [];
  for (const question of questions) {
    const { candidates } = await knowledge.findCandidates({ tenantId, query: question.question, context: question.context ?? [], collections: COLLECTIONS });
    asked.push({ question, candidates });
  }
  await db.close();

  if (isCalibrating) {
    const measured = calibrate(asked);
    writeFileSync(TUNING, `${JSON.stringify({ ...tunings, [model]: measured }, null, 2)}\n`);
    console.log(`Measured for ${model}: ${JSON.stringify(measured)}`);
    console.log(`Right with these questions: ${percent(success(asked, measured))}. With questions it had not seen: ${percent(crossValidate(asked))}`);
    console.log("Saved in search-tuning.json. Now run it with --save.");
    return 0;
  }

  const results = asked.map((one) => ({ id: one.question.id, checks: ask(one, tuning) }));
  const failed = Object.fromEntries(NAMES.map((name) => [name, results.filter(({ checks }) => checks[name] === false).map(({ id }) => id)])) as Record<Check, string[]>;
  const passed = Object.fromEntries(NAMES.map((name) => [name, results.filter(({ checks }) => checks[name] === true).length])) as Record<Check, number>;

  const before: Baseline | undefined = existsSync(BASELINE) ? baselineSchema.parse(JSON.parse(readFileSync(BASELINE, "utf8"))) : undefined;
  console.log(`${SCENARIO}: ${questions.length} questions, with the vector model "${model}"`);
  console.log(embeddings.name === "mock" ? "It is a fake model that compares letters. These numbers prove that the search works, not how good it is with a real one.\n" : "");
  for (const name of NAMES) {
    const total = passed[name] + failed[name].length;
    const change = before === undefined || before.passed[name] === passed[name] ? "" : `   it was ${before.passed[name]}`;
    console.log(`${CHECKS[name].padEnd(56)} ${String(passed[name]).padStart(2)} of ${total}  ${percent(passed[name] / total)}${change}`);
  }
  for (const name of NAMES) if (failed[name].length > 0) console.log(`\nFailed "${CHECKS[name]}": ${failed[name].join(", ")}`);

  if (argv.includes("--save")) {
    const baseline: Baseline = { about: `Written by "npm run knowledge:score -- --save"${embeddings.name === "mock" ? ". Of a fake vector model: it says nothing about a real one" : ""}`, model, passed, failed };
    writeFileSync(BASELINE, `${JSON.stringify(baseline, null, 2)}\n`);
    console.log("\nSaved as the new baseline.");
    return 0;
  }
  if (before === undefined || before.model !== model) {
    console.error("\nThere is no baseline for this model. Save one with --save.");
    return 1;
  }
  const worse = NAMES.filter((name) => passed[name] < before.passed[name]);
  if (worse.length > 0) {
    const fresh = NAMES.flatMap((name) => failed[name].filter((id) => !(before.failed[name] ?? []).includes(id)).map((id) => `${id} (${name})`));
    console.error(`\nWORSE than the baseline. New failures: ${fresh.join(", ")}`);
    return 1;
  }
  console.log("\nNot worse than the baseline.");
  return 0;
}

exit(await main());
