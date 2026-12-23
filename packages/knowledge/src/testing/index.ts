/** Public entry "@ai-agents/knowledge/testing": the invented businesses of `scenarios/`, for demos, tests and evals. */
import { readFileSync } from "node:fs";
import { z } from "zod";
import { tuningSchema, type Tunings } from "../tuning.ts";

const documentSchema = z.strictObject({
  file: z.string(),
  title: z.string(),
  collection: z.string(),
  type: z.enum(["pdf", "docx", "markdown", "html", "text", "csv", "faq"]),
  uploadedAt: z.iso.datetime(),
  validUntil: z.iso.datetime().optional(),
  /** What the document is there to prove. */
  trap: z.string().optional(),
});
export type ScenarioDocument = z.infer<typeof documentSchema>;

export interface Scenario {
  folder: URL;
  /** In the order in which they were uploaded. */
  documents: ScenarioDocument[];
  tunings: Tunings;
  contentOf: (file: string) => Uint8Array;
}

/** A folder of `scenarios` with the files of a business. */
export function loadScenario(name: string): Scenario {
  const folder = new URL(`${name}/`, new URL("../../../../scenarios/", import.meta.url));
  const readJson = (file: string): unknown => JSON.parse(readFileSync(new URL(file, folder), "utf8"));
  return {
    folder,
    documents: z.array(documentSchema).parse(readJson("documents.json")),
    tunings: z.record(z.string(), tuningSchema).parse(readJson("search-tuning.json")),
    contentOf: (file) => new Uint8Array(readFileSync(new URL(`documents/${file}`, folder))),
  };
}
