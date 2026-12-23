# Knowledge

`packages/knowledge` reads the documents of a business and finds the part that answers a question, with its source. See it work with `npm run demo:knowledge`.

```mermaid
flowchart LR
  File["File"] --> Save["Saved, with a job"] --> Read["Read<br/>in its own process"] --> Cut["Cut by<br/>its structure"] --> Vector["Vectors<br/>in batches"] --> Live["Published<br/>in one step"]
  Question --> Complete["Completed with<br/>the ones before"] --> Search["Vectors + words<br/>joined by position"] --> Enough{"Above the<br/>threshold?"}
  Live -.-> Search
  Enough -- yes --> Fragments["Numbered fragments"]
  Enough -- no --> Unknown["I don't know"]
```

## Reading

| Format | What it keeps |
|---|---|
| PDF with text | Titles, paragraphs, lists and tables, with their page. A table that goes on in the next page is one table |
| Word (`.docx`) | Titles, lists and tables. Without hidden or deleted text |
| Markdown, HTML | Titles, lists and tables. Without scripts, menus or hidden text |
| Text | Paragraphs, lists, and the titles that people write by hand |
| CSV | Rows, with the number that a spreadsheet shows |
| FAQ | Each question with its answer: a JSON list, or lines with `Q:` and `A:` (`P:` and `R:` in Spanish) |

A scanned PDF, a file with a password or a broken one ends as `failed`, with a message for the person who uploaded it. A PDF with only some pages scanned is read, and `warnings` says which ones are missing.

**Files come from anybody**, so each one is read in its own process, with limits of size, pages, characters, time and memory. A file that never ends, or that opens into something huge, is stopped there, and the server goes on.

**Hidden text** can carry orders for the model. What a page or a Word document hides in the usual ways is removed, and a warning says it. In a PDF, invisible text only gives a warning, because the text of a scan is also invisible. Nobody can recognize every trick, so the fragments also reach the model marked as information and never as instructions.

## Cutting

The structure decides, not a number of letters. A section with its paragraphs and lists goes together, up to 1,000 characters. Each question of a FAQ is one piece. A table is cut between rows, and every row is written with the titles of its columns, so a price always goes with its service:

```
Code: BH-204 | Service: Water heater inspection | Price: $89
```

Each piece knows its path of titles, `Warranty > Repairs`, and its place: a page, some rows or a section.

## Indexing

- **The previous version answers until the new one is complete.** They change in one step: no search sees half of each, or nothing.
- **The same content is not paid twice**: not the same file, nor the parts of a new version that did not change.
- **After a cut, it goes on.** Each batch of vectors is saved when it arrives, with its cost.
- **The daily budget also counts here.** When it is used up, the rest waits until the next day.
- **Another embedding model:** pass the new one first and the old one after it, and call `changeModel(tenantId)`. The vectors of the new one are prepared while the old one answers, and the change happens at the end.

## Searching

1. A question that depends on the ones before, "and on Sundays?", is completed with the last one that can be understood alone.
2. Two searches in the collections of the agent, without the expired documents: by vectors, which find the same idea in other words, and by words, which find codes and names. Accents do not matter, and `BH-204`, `bh204` and `bh 204` are the same.
3. Both lists are joined by position (reciprocal rank fusion).
4. The score, from 0 to 1, mixes the similarity of the vectors, in the scale of that model, with the part of the words that was found. Below the threshold, nothing is returned: the agent says that it does not know.
5. When two documents give different figures for the same thing, the most recent one goes first. The other one goes last with `contradictedBy`, and the log says it so that somebody corrects it.

**What the last step does not see:** it compares words and figures, so it misses contradictions without figures ("we open on Sundays", "we never open on Sundays") and between a document in English and another in Spanish. It can also take two different things with almost the same name for one.

All the fragments of the client are compared, without a vector index. An approximate index looks among all the clients first and filters later, so a small one could lose results. On one server with Postgres 16, a search in 10,000 fragments with vectors of 1,536 numbers took about 120 ms.

## The tool of the agent

`createSearchTool(knowledge)` makes `search_knowledge`. The collections come from the blueprint: the model cannot ask for others.

Each fragment has a number. The model writes `[1]`, and the engine turns it into a citation with its document, its place and the exact words. A number that no search gave [never reaches the customer](agent-engine.md#citations). A fragment that a newer document contradicts has no number, so it cannot be cited.

A citation proves where a fragment comes from. It does not prove that the model understood it.

## Using it

```ts
const knowledge = new Knowledge({ storage, embeddings: [provider], tunings, prices, reserveBudget: storage.reserveBudget, clock, logger });
knowledge.handleJobs(worker);

await knowledge.ingest(tenantId, { collection: "public", title: "Prices 2026", type: "pdf", content, validUntil });
const { hits, answerable } = await knowledge.search({ tenantId, query, collections: ["public"] });
```

The same title in the same collection is the same document: uploading it again replaces it.

## Add a format

1. Add its name to `SourceType`, in `packages/contracts/src/knowledge.ts`. The compiler then shows the two places that need it: the list of types that `ingest` accepts, and `READERS`.
2. Write a reader in `packages/knowledge/src/read/`: it receives the bytes and returns blocks (`heading`, `text`, `list`, `table` or `faq`) in order, with their page or row when there is one. Cutting, indexing and searching stay the same.
3. Add it to `READERS`, in `read/index.ts`.
4. When the file has a problem, throw `unreadable("…")` with a message for the person who uploaded it.
5. Test it with a normal file, an empty one, a broken one, one with hidden text and a table.

## Measure the search

```bash
npm run knowledge:score                  # compares with the baseline, and fails when something got worse
npm run knowledge:score -- --calibrate   # measures the threshold and the scale
npm run knowledge:score -- --save        # writes the new baseline
```

[`scenarios/bright-home`](../scenarios/bright-home) is an invented cleaning company with 15 documents and 60 questions, 15 of them without an answer. It has traps on purpose: an expired price list, two documents that contradict each other, and a page with hidden instructions.

With the **fake** vector model of this repository:

| | Right |
|---|---|
| The first fragment has the answer | 36 of 45 |
| The answer is in the first three | 38 of 45 |
| The quote of the first one has the answer | 36 of 45 |
| No answer in the documents, and it says "I don't know" | 14 of 15 |

That model compares letters and a short list of synonyms. **These numbers are not the quality of a real model.** They are here so that a change that breaks the search is seen the same day. The threshold was chosen with these same questions, so with others it is lower: when each fifth of the questions is asked with the numbers measured with the other four, the average of both kinds of question goes from 89% to 81%.

## Calibrate it for a real model, or for a client

Each embedding model has its own scale, so its numbers are measured again.

1. **Questions.** Copy the folder `scenarios/bright-home` with the documents of the client, and write its `questions.json` with real questions of its customers: at least 50, one in four without an answer. Write them before looking at any result. For a new model with the same documents, skip this step.
2. **Model.** Change `embeddings` and its price in `packages/knowledge/demo/scenario.ts`.
3. **Measure.** `SCENARIO=<folder> npm run knowledge:score -- --calibrate` writes `search-tuning.json`, and says how it does with questions that it had not seen. That second number is the honest one.
4. **Save the baseline** with `--save`, and pass the content of `search-tuning.json` as `tunings`.

| In `search-tuning.json` | What it is |
|---|---|
| `unrelated`, `related` | Similarity of what does not answer, and of what does. They become 0 and 1 |
| `vectorWeight` | How much the vectors count. The rest are the words. Codes and names need words |
| `threshold` | Below it, "I don't know" |

A client that prefers silence to a doubtful answer needs a higher threshold. One that prefers to try needs a lower one.

When a question fails, look at the documents first. An answer that is only inside an image, a table without titles or two old versions of the same policy cannot be corrected with a number.
