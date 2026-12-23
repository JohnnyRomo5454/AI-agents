# Add a type of document

A type is one file of data: its fields, its rules and what makes two documents the same. The process, the checks, the review and the API do not change. [A test](../agents/document-reader/test/process.test.ts) adds a packing slip this way.

## 1. Write the definition

Create `agents/document-reader/definitions/<type>.ts`:

```ts
import { defineDocument } from "@ai-agents/documents";

interface PackingSlip {
  number: string | null;
  date: string | null;
  boxes: number | null;
}

export const packingSlip = defineDocument<PackingSlip>({
  type: "packing-slip",
  version: 1,
  // The model reads this to know which documents are of this type.
  description: "What came in a delivery, with its number of boxes",
  fields: {
    number: { kind: "code", description: "Number of the slip", labels: ["slip no", "albarán"] },
    date: { kind: "date", description: "Day of the delivery", labels: ["date", "fecha"] },
    boxes: { kind: "number", description: "Boxes delivered", labels: ["boxes", "cajas"] },
  },
  rules: [{ id: "boxes", fields: ["boxes"], check: ({ boxes }) => boxes === null || boxes > 0 || "A delivery without boxes" }],
  // Two documents with the same key are the same one.
  duplicateKey: ({ number }) => number,
});
```

Then add it to `definitions` in [`definitions/index.ts`](../agents/document-reader/definitions/index.ts).

| Part | What it is for |
|---|---|
| `kind` | `text`, `code`, `money`, `number`, `date`, `currency`, `checkbox` or `yesNo`. Code parses the value from what the model copied |
| `labels` | The words next to the value. A value whose quote has none of them waits for a person. **Give them**: without labels, the subtotal can pass as the total |
| `notLabels` | Words that mean that the quote is about something else |
| `optional` | It can be missing. If one of its labels is in the document, a person still looks |
| A list | `{ kind: "list", columns }`, and each column has its `header` words. Rows are read in the order of the titles |
| `rules` | `true`, or the message that the person will read. They run again after each correction |
| `amountField`, `supplierField` | For the policy "review from an amount", and for the accuracy by supplier |
| `derive` | What code works out, such as [the last day to give notice](../agents/document-reader/definitions/service-contract.ts) |
| `match` | Another document that must agree, such as [the order of an invoice](../agents/document-reader/definitions/invoice.ts) |

`description` of a type and of each field is what the model reads: write it for a person who has never seen your business.

## 2. Measure it before trusting it

Add some documents with their right answers to [`testset/`](../agents/document-reader/testset): invented ones, never of a client. Then:

```bash
npm run documents:score
```

The last line must say `Errors that passed without review: 0`. The mock model only reads the types of the demo ([`mock/reader.ts`](../agents/document-reader/mock/reader.ts)), so a new type needs a few lines there to be tried without a real model.
