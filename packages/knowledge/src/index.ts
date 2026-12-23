/** Public entry: other packages can import only what is exported here. */
export { Knowledge, type KnowledgeOptions } from "./knowledge-base.ts";
export { toResult, type Candidate } from "./rank.ts";
export type { ReadLimits } from "./read/blocks.ts";
export { createSearchTool, type SearchKnowledgeOutput } from "./tool.ts";
export { scoreOf, tuningSchema, type SearchTuning, type Tunings } from "./tuning.ts";
export { topicOf } from "./words.ts";
